// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721Burnable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/interfaces/IERC2981.sol";

/**
 * @title NFTTicket
 * @dev ERC-721 contract for event tickets with royalty support
 */
contract NFTTicket is ERC721, ERC721URIStorage, ERC721Burnable, Ownable, ReentrancyGuard, IERC2981 {
    uint256 private _nextTokenId = 1;
    uint256 public ticketPrice;
    uint256 public maxSupply;
    uint256 public totalMinted;
    
    address public eventContract;
    address public royaltyRecipient;
    uint96 public royaltyFee; // Basis points (e.g., 250 = 2.5%)
    
    bool public saleActive = false;
    bool public transfersEnabled = true;
    
    mapping(uint256 => bool) public usedTickets;
    mapping(address => uint256[]) public userTickets;
    
    event TicketMinted(address indexed to, uint256 indexed tokenId, uint256 eventId);
    event TicketUsed(uint256 indexed tokenId, address indexed user);
    event TicketRefunded(uint256 indexed tokenId, address indexed user, uint256 amount);
    event SaleStatusChanged(bool active);
    event TransferStatusChanged(bool enabled);
    
    constructor(
        string memory name,
        string memory symbol,
        uint256 _ticketPrice,
        uint256 _maxSupply,
        address _eventContract,
        address _royaltyRecipient,
        uint96 _royaltyFee
    ) ERC721(name, symbol) {
        ticketPrice = _ticketPrice;
        maxSupply = _maxSupply;
        eventContract = _eventContract;
        royaltyRecipient = _royaltyRecipient;
        royaltyFee = _royaltyFee;
    }
    
    modifier onlyEventContract() {
        require(msg.sender == eventContract || msg.sender == owner(), "Not authorized");
        _;
    }
    
    /**
     * @dev Mint a ticket to the specified address
     */
    function mintTicket(address to, string memory uri) external payable nonReentrant {
        require(saleActive, "Sale not active");
        require(totalMinted < maxSupply, "Max supply reached");
        require(msg.value >= ticketPrice, "Insufficient payment");
        
        uint256 tokenId = _nextTokenId++;
        totalMinted++;
        
        _safeMint(to, tokenId);
        _setTokenURI(tokenId, uri);
        userTickets[to].push(tokenId);
        
        emit TicketMinted(to, tokenId, 0); // eventId can be passed as parameter
        
        // Refund excess payment
        if (msg.value > ticketPrice) {
            payable(msg.sender).transfer(msg.value - ticketPrice);
        }
    }
    
    /**
     * @dev Batch mint tickets
     */
    function batchMintTickets(address[] calldata recipients, string[] calldata uris) 
        external 
        payable 
        onlyEventContract 
        nonReentrant 
    {
        require(recipients.length == uris.length, "Arrays length mismatch");
        require(totalMinted + recipients.length <= maxSupply, "Would exceed max supply");
        require(msg.value >= ticketPrice * recipients.length, "Insufficient payment");
        
        for (uint256 i = 0; i < recipients.length; i++) {
            uint256 tokenId = _nextTokenId++;
            totalMinted++;
            
            _safeMint(recipients[i], tokenId);
            _setTokenURI(tokenId, uris[i]);
            userTickets[recipients[i]].push(tokenId);
            
            emit TicketMinted(recipients[i], tokenId, 0);
        }
    }
    
    /**
     * @dev Use a ticket (mark as used)
     */
    function useTicket(uint256 tokenId) external {
        require(_exists(tokenId), "Token does not exist");
        require(ownerOf(tokenId) == msg.sender || msg.sender == eventContract, "Not ticket owner");
        require(!usedTickets[tokenId], "Ticket already used");
        
        usedTickets[tokenId] = true;
        emit TicketUsed(tokenId, ownerOf(tokenId));
    }
    
    /**
     * @dev Refund a ticket (burn and return payment)
     */
    function refundTicket(uint256 tokenId) external nonReentrant {
        require(_exists(tokenId), "Token does not exist");
        require(ownerOf(tokenId) == msg.sender, "Not ticket owner");
        require(!usedTickets[tokenId], "Cannot refund used ticket");
        
        address ticketOwner = ownerOf(tokenId);
        
        // Remove from user tickets array
        uint256[] storage tickets = userTickets[ticketOwner];
        for (uint256 i = 0; i < tickets.length; i++) {
            if (tickets[i] == tokenId) {
                tickets[i] = tickets[tickets.length - 1];
                tickets.pop();
                break;
            }
        }
        
        _burn(tokenId);
        totalMinted--;
        
        // Refund the ticket price
        payable(ticketOwner).transfer(ticketPrice);
        
        emit TicketRefunded(tokenId, ticketOwner, ticketPrice);
    }
    
    /**
     * @dev Get user's ticket count
     */
    function getUserTicketCount(address user) external view returns (uint256) {
        return userTickets[user].length;
    }
    
    /**
     * @dev Get user's tickets
     */
    function getUserTickets(address user) external view returns (uint256[] memory) {
        return userTickets[user];
    }
    
    /**
     * @dev Check if ticket is used
     */
    function isTicketUsed(uint256 tokenId) external view returns (bool) {
        return usedTickets[tokenId];
    }
    
    /**
     * @dev Toggle sale status
     */
    function toggleSale() external onlyOwner {
        saleActive = !saleActive;
        emit SaleStatusChanged(saleActive);
    }
    
    /**
     * @dev Toggle transfer status
     */
    function toggleTransfers() external onlyOwner {
        transfersEnabled = !transfersEnabled;
        emit TransferStatusChanged(transfersEnabled);
    }
    
    /**
     * @dev Update ticket price
     */
    function updateTicketPrice(uint256 newPrice) external onlyOwner {
        ticketPrice = newPrice;
    }
    
    /**
     * @dev Update royalty info
     */
    function updateRoyaltyInfo(address recipient, uint96 fee) external onlyOwner {
        royaltyRecipient = recipient;
        royaltyFee = fee;
    }
    
    /**
     * @dev Withdraw contract balance
     */
    function withdraw() external onlyOwner {
        uint256 balance = address(this).balance;
        require(balance > 0, "No funds to withdraw");
        payable(owner()).transfer(balance);
    }
    
    /**
     * @dev Override transfer functions to check if transfers are enabled
     */
    function _beforeTokenTransfer(
        address from,
        address to,
        uint256 tokenId,
        uint256 batchSize
    ) internal virtual override {
        if (from != address(0) && to != address(0)) {
            require(transfersEnabled, "Transfers disabled");
        }
        super._beforeTokenTransfer(from, to, tokenId, batchSize);
    }
    
    /**
     * @dev See {IERC2981-royaltyInfo}
     */
    function royaltyInfo(uint256 tokenId, uint256 salePrice)
        external
        view
        override
        returns (address receiver, uint256 royaltyAmount)
    {
        require(_exists(tokenId), "Token does not exist");
        return (royaltyRecipient, (salePrice * royaltyFee) / 10000);
    }
    
    /**
     * @dev See {IERC165-supportsInterface}
     */
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC721URIStorage, IERC165)
        returns (bool)
    {
        return interfaceId == type(IERC2981).interfaceId || super.supportsInterface(interfaceId);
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