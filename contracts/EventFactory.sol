// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "./NFTTicket.sol";

/**
 * @title EventFactory
 * @dev Factory contract for creating and managing events with NFT tickets
 */
contract EventFactory is Ownable, ReentrancyGuard {
    struct Event {
        uint256 id;
        string title;
        string description;
        string imageUri;
        address creator;
        address ticketContract;
        uint256 startTime;
        uint256 endTime;
        uint256 ticketPrice;
        uint256 maxAttendees;
        uint256 totalTicketsSold;
        bool isActive;
        bool isPublic;
        string venue;
        string[] tags;
    }
    
    uint256 private _nextEventId = 1;
    uint256 public platformFee = 250; // 2.5% in basis points
    address public feeRecipient;
    
    mapping(uint256 => Event) public events;
    mapping(address => uint256[]) public creatorEvents;
    mapping(address => uint256[]) public userAttendedEvents;
    
    uint256[] public allEventIds;
    
    event EventCreated(
        uint256 indexed eventId,
        address indexed creator,
        address indexed ticketContract,
        string title,
        uint256 startTime,
        uint256 ticketPrice
    );
    
    event EventUpdated(uint256 indexed eventId, address indexed creator);
    event EventCancelled(uint256 indexed eventId, address indexed creator);
    event TicketPurchased(uint256 indexed eventId, address indexed buyer, uint256 ticketId);
    
    constructor(address _feeRecipient) {
        feeRecipient = _feeRecipient;
    }
    
    /**
     * @dev Create a new event with NFT ticketing
     */
    function createEvent(
        string memory title,
        string memory description,
        string memory imageUri,
        uint256 startTime,
        uint256 endTime,
        uint256 ticketPrice,
        uint256 maxAttendees,
        bool isPublic,
        string memory venue,
        string[] memory tags
    ) external nonReentrant returns (uint256 eventId, address ticketContract) {
        require(startTime > block.timestamp, "Start time must be in future");
        require(endTime > startTime, "End time must be after start time");
        require(maxAttendees > 0, "Max attendees must be greater than 0");
        require(bytes(title).length > 0, "Title cannot be empty");
        
        eventId = _nextEventId++;
        
        // Create NFT ticket contract for this event
        string memory ticketName = string(abi.encodePacked("Ticket: ", title));
        string memory ticketSymbol = string(abi.encodePacked("TKT", _toString(eventId)));
        
        NFTTicket nftTicket = new NFTTicket(
            ticketName,
            ticketSymbol,
            ticketPrice,
            maxAttendees,
            address(this),
            msg.sender, // Event creator receives royalties
            250 // 2.5% royalty
        );
        
        ticketContract = address(nftTicket);
        
        events[eventId] = Event({
            id: eventId,
            title: title,
            description: description,
            imageUri: imageUri,
            creator: msg.sender,
            ticketContract: ticketContract,
            startTime: startTime,
            endTime: endTime,
            ticketPrice: ticketPrice,
            maxAttendees: maxAttendees,
            totalTicketsSold: 0,
            isActive: true,
            isPublic: isPublic,
            venue: venue,
            tags: tags
        });
        
        creatorEvents[msg.sender].push(eventId);
        allEventIds.push(eventId);
        
        // Activate ticket sales
        nftTicket.toggleSale();
        
        emit EventCreated(eventId, msg.sender, ticketContract, title, startTime, ticketPrice);
    }
    
    /**
     * @dev Purchase a ticket for an event
     */
    function purchaseTicket(uint256 eventId, string memory tokenUri) 
        external 
        payable 
        nonReentrant 
    {
        Event storage eventData = events[eventId];
        require(eventData.isActive, "Event is not active");
        require(eventData.isPublic || eventData.creator == msg.sender, "Event is private");
        require(block.timestamp < eventData.startTime, "Event has already started");
        require(eventData.totalTicketsSold < eventData.maxAttendees, "Event is sold out");
        
        NFTTicket ticketContract = NFTTicket(eventData.ticketContract);
        
        // Calculate platform fee
        uint256 fee = (msg.value * platformFee) / 10000;
        uint256 creatorAmount = msg.value - fee;
        
        // Forward payment to ticket contract for minting
        ticketContract.mintTicket{value: creatorAmount}(msg.sender, tokenUri);
        
        // Send platform fee
        if (fee > 0) {
            payable(feeRecipient).transfer(fee);
        }
        
        eventData.totalTicketsSold++;
        
        // Add to user's attended events if not already added
        bool alreadyAttended = false;
        uint256[] storage userEvents = userAttendedEvents[msg.sender];
        for (uint256 i = 0; i < userEvents.length; i++) {
            if (userEvents[i] == eventId) {
                alreadyAttended = true;
                break;
            }
        }
        if (!alreadyAttended) {
            userAttendedEvents[msg.sender].push(eventId);
        }
        
        emit TicketPurchased(eventId, msg.sender, 0); // tokenId would need to be returned from mint
    }
    
    /**
     * @dev Update event details (only creator)
     */
    function updateEvent(
        uint256 eventId,
        string memory title,
        string memory description,
        string memory imageUri,
        uint256 startTime,
        uint256 endTime,
        bool isPublic,
        string memory venue,
        string[] memory tags
    ) external {
        Event storage eventData = events[eventId];
        require(eventData.creator == msg.sender, "Only creator can update");
        require(eventData.isActive, "Event is not active");
        require(startTime > block.timestamp, "Start time must be in future");
        require(endTime > startTime, "End time must be after start time");
        
        eventData.title = title;
        eventData.description = description;
        eventData.imageUri = imageUri;
        eventData.startTime = startTime;
        eventData.endTime = endTime;
        eventData.isPublic = isPublic;
        eventData.venue = venue;
        eventData.tags = tags;
        
        emit EventUpdated(eventId, msg.sender);
    }
    
    /**
     * @dev Cancel an event (only creator)
     */
    function cancelEvent(uint256 eventId) external {
        Event storage eventData = events[eventId];
        require(eventData.creator == msg.sender, "Only creator can cancel");
        require(eventData.isActive, "Event already cancelled");
        
        eventData.isActive = false;
        
        // Disable ticket sales
        NFTTicket ticketContract = NFTTicket(eventData.ticketContract);
        if (ticketContract.saleActive()) {
            ticketContract.toggleSale();
        }
        
        emit EventCancelled(eventId, msg.sender);
    }
    
    /**
     * @dev Get event details
     */
    function getEvent(uint256 eventId) external view returns (Event memory) {
        return events[eventId];
    }
    
    /**
     * @dev Get events created by a user
     */
    function getCreatorEvents(address creator) external view returns (uint256[] memory) {
        return creatorEvents[creator];
    }
    
    /**
     * @dev Get events attended by a user
     */
    function getUserAttendedEvents(address user) external view returns (uint256[] memory) {
        return userAttendedEvents[user];
    }
    
    /**
     * @dev Get all public events
     */
    function getPublicEvents() external view returns (uint256[] memory) {
        uint256 count = 0;
        for (uint256 i = 0; i < allEventIds.length; i++) {
            if (events[allEventIds[i]].isPublic && events[allEventIds[i]].isActive) {
                count++;
            }
        }
        
        uint256[] memory publicEvents = new uint256[](count);
        uint256 index = 0;
        for (uint256 i = 0; i < allEventIds.length; i++) {
            if (events[allEventIds[i]].isPublic && events[allEventIds[i]].isActive) {
                publicEvents[index] = allEventIds[i];
                index++;
            }
        }
        
        return publicEvents;
    }
    
    /**
     * @dev Get upcoming events
     */
    function getUpcomingEvents() external view returns (uint256[] memory) {
        uint256 count = 0;
        for (uint256 i = 0; i < allEventIds.length; i++) {
            if (events[allEventIds[i]].startTime > block.timestamp && 
                events[allEventIds[i]].isActive && 
                events[allEventIds[i]].isPublic) {
                count++;
            }
        }
        
        uint256[] memory upcomingEvents = new uint256[](count);
        uint256 index = 0;
        for (uint256 i = 0; i < allEventIds.length; i++) {
            if (events[allEventIds[i]].startTime > block.timestamp && 
                events[allEventIds[i]].isActive && 
                events[allEventIds[i]].isPublic) {
                upcomingEvents[index] = allEventIds[i];
                index++;
            }
        }
        
        return upcomingEvents;
    }
    
    /**
     * @dev Update platform fee (only owner)
     */
    function updatePlatformFee(uint256 newFee) external onlyOwner {
        require(newFee <= 1000, "Fee cannot exceed 10%");
        platformFee = newFee;
    }
    
    /**
     * @dev Update fee recipient (only owner)
     */
    function updateFeeRecipient(address newRecipient) external onlyOwner {
        require(newRecipient != address(0), "Invalid recipient");
        feeRecipient = newRecipient;
    }
    
    /**
     * @dev Convert uint to string
     */
    function _toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) {
            return "0";
        }
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }
        return string(buffer);
    }
}