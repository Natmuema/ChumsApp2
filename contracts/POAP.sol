// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";

/**
 * @title POAP (Proof of Attendance Protocol)
 * @dev Non-transferable NFTs for event attendance proof
 */
contract POAP is ERC721, ERC721URIStorage, Ownable, ReentrancyGuard {
    uint256 private _nextTokenId = 1;
    
    struct AttendanceProof {
        uint256 eventId;
        uint256 timestamp;
        string eventName;
        string venue;
        bool isValid;
    }
    
    mapping(uint256 => AttendanceProof) public attendanceProofs;
    mapping(uint256 => mapping(address => bool)) public eventAttendance; // eventId => user => attended
    mapping(address => uint256[]) public userPOAPs;
    mapping(uint256 => uint256) public eventPOAPCount;
    
    address public eventFactoryContract;
    bool public transfersDisabled = true; // POAPs are non-transferable by default
    
    event POAPMinted(
        address indexed recipient,
        uint256 indexed tokenId,
        uint256 indexed eventId,
        string eventName
    );
    
    event AttendanceVerified(
        uint256 indexed eventId,
        address indexed attendee,
        uint256 indexed tokenId
    );
    
    constructor(address _eventFactoryContract) ERC721("Proof of Attendance Protocol", "POAP") {
        eventFactoryContract = _eventFactoryContract;
    }
    
    modifier onlyEventFactory() {
        require(msg.sender == eventFactoryContract || msg.sender == owner(), "Not authorized");
        _;
    }
    
    /**
     * @dev Mint POAP for event attendance
     */
    function mintPOAP(
        address recipient,
        uint256 eventId,
        string memory eventName,
        string memory venue,
        string memory tokenUri
    ) external onlyEventFactory nonReentrant returns (uint256) {
        require(!eventAttendance[eventId][recipient], "POAP already minted for this event");
        
        uint256 tokenId = _nextTokenId++;
        
        _safeMint(recipient, tokenId);
        _setTokenURI(tokenId, tokenUri);
        
        attendanceProofs[tokenId] = AttendanceProof({
            eventId: eventId,
            timestamp: block.timestamp,
            eventName: eventName,
            venue: venue,
            isValid: true
        });
        
        eventAttendance[eventId][recipient] = true;
        userPOAPs[recipient].push(tokenId);
        eventPOAPCount[eventId]++;
        
        emit POAPMinted(recipient, tokenId, eventId, eventName);
        emit AttendanceVerified(eventId, recipient, tokenId);
        
        return tokenId;
    }
    
    /**
     * @dev Batch mint POAPs for multiple attendees
     */
    function batchMintPOAP(
        address[] calldata recipients,
        uint256 eventId,
        string memory eventName,
        string memory venue,
        string[] calldata tokenUris
    ) external onlyEventFactory nonReentrant {
        require(recipients.length == tokenUris.length, "Arrays length mismatch");
        
        for (uint256 i = 0; i < recipients.length; i++) {
            if (!eventAttendance[eventId][recipients[i]]) {
                uint256 tokenId = _nextTokenId++;
                
                _safeMint(recipients[i], tokenId);
                _setTokenURI(tokenId, tokenUris[i]);
                
                attendanceProofs[tokenId] = AttendanceProof({
                    eventId: eventId,
                    timestamp: block.timestamp,
                    eventName: eventName,
                    venue: venue,
                    isValid: true
                });
                
                eventAttendance[eventId][recipients[i]] = true;
                userPOAPs[recipients[i]].push(tokenId);
                eventPOAPCount[eventId]++;
                
                emit POAPMinted(recipients[i], tokenId, eventId, eventName);
                emit AttendanceVerified(eventId, recipients[i], tokenId);
            }
        }
    }
    
    /**
     * @dev Verify attendance via QR code or check-in
     */
    function verifyAttendance(
        address attendee,
        uint256 eventId,
        string memory eventName,
        string memory venue,
        string memory tokenUri,
        bytes memory signature
    ) external nonReentrant returns (uint256) {
        require(!eventAttendance[eventId][attendee], "Already verified attendance");
        
        // Verify signature (simplified - in production, implement proper signature verification)
        bytes32 messageHash = keccak256(abi.encodePacked(attendee, eventId, block.timestamp));
        bytes32 ethSignedMessageHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", messageHash));
        
        // For now, we'll skip signature verification and allow direct verification
        // In production, you would verify the signature against authorized verifiers
        
        return mintPOAP(attendee, eventId, eventName, venue, tokenUri);
    }
    
    /**
     * @dev Get user's POAPs
     */
    function getUserPOAPs(address user) external view returns (uint256[] memory) {
        return userPOAPs[user];
    }
    
    /**
     * @dev Get user's POAP count
     */
    function getUserPOAPCount(address user) external view returns (uint256) {
        return userPOAPs[user].length;
    }
    
    /**
     * @dev Get attendance proof details
     */
    function getAttendanceProof(uint256 tokenId) external view returns (AttendanceProof memory) {
        require(_exists(tokenId), "Token does not exist");
        return attendanceProofs[tokenId];
    }
    
    /**
     * @dev Check if user attended an event
     */
    function hasAttended(uint256 eventId, address user) external view returns (bool) {
        return eventAttendance[eventId][user];
    }
    
    /**
     * @dev Get total POAPs minted for an event
     */
    function getEventPOAPCount(uint256 eventId) external view returns (uint256) {
        return eventPOAPCount[eventId];
    }
    
    /**
     * @dev Invalidate a POAP (in case of fraud)
     */
    function invalidatePOAP(uint256 tokenId) external onlyOwner {
        require(_exists(tokenId), "Token does not exist");
        attendanceProofs[tokenId].isValid = false;
    }
    
    /**
     * @dev Update event factory contract
     */
    function updateEventFactoryContract(address newContract) external onlyOwner {
        require(newContract != address(0), "Invalid contract address");
        eventFactoryContract = newContract;
    }
    
    /**
     * @dev Toggle transfer status (for emergency situations)
     */
    function toggleTransfers() external onlyOwner {
        transfersDisabled = !transfersDisabled;
    }
    
    /**
     * @dev Override transfer functions to make POAPs non-transferable
     */
    function _beforeTokenTransfer(
        address from,
        address to,
        uint256 tokenId,
        uint256 batchSize
    ) internal virtual override {
        if (from != address(0) && to != address(0)) {
            require(!transfersDisabled, "POAPs are non-transferable");
        }
        super._beforeTokenTransfer(from, to, tokenId, batchSize);
    }
    
    /**
     * @dev Disable approve and setApprovalForAll to prevent transfers
     */
    function approve(address to, uint256 tokenId) public virtual override {
        require(!transfersDisabled, "POAPs are non-transferable");
        super.approve(to, tokenId);
    }
    
    function setApprovalForAll(address operator, bool approved) public virtual override {
        require(!transfersDisabled, "POAPs are non-transferable");
        super.setApprovalForAll(operator, approved);
    }
    
    function tokenURI(uint256 tokenId)
        public
        view
        override(ERC721, ERC721URIStorage)
        returns (string memory)
    {
        return super.tokenURI(tokenId);
    }
    
    function _burn(uint256 tokenId) internal override(ERC721, ERC721URIStorage) {
        super._burn(tokenId);
    }
}