// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";

/**
 * @title IncentiveContract
 * @dev Manages rewards and incentives for early adopters and loyal users
 */
contract IncentiveContract is ERC721, ERC721URIStorage, Ownable, ReentrancyGuard {
    uint256 private _nextBadgeId = 1;
    
    // Reward Token (can be external ERC20 or ETH)
    address public rewardToken;
    uint256 public earlyBirdReward = 100 * 10**18; // 100 tokens
    uint256 public referralReward = 50 * 10**18; // 50 tokens
    uint256 public loyaltyReward = 25 * 10**18; // 25 tokens per POAP
    
    // Early bird settings
    uint256 public earlyBirdLimit = 10; // First 10 users
    uint256 public earlyBirdCount = 0;
    
    // Badge types
    enum BadgeType {
        EarlyBird,
        Referrer,
        SuperFan,
        EventCreator,
        Loyal
    }
    
    struct Badge {
        BadgeType badgeType;
        uint256 timestamp;
        string metadata;
        bool isActive;
    }
    
    struct UserStats {
        uint256 totalRewards;
        uint256 referralCount;
        uint256 eventsAttended;
        uint256 eventsCreated;
        bool isEarlyBird;
        uint256[] badges;
    }
    
    mapping(uint256 => Badge) public badges;
    mapping(address => UserStats) public userStats;
    mapping(address => address) public referrers; // user => referrer
    mapping(address => address[]) public referrals; // referrer => referrals
    mapping(address => bool) public hasClaimedEarlyBird;
    
    address public poapContract;
    address public eventFactoryContract;
    
    event EarlyBirdRewardClaimed(address indexed user, uint256 amount);
    event ReferralRewardClaimed(address indexed referrer, address indexed referred, uint256 amount);
    event LoyaltyRewardClaimed(address indexed user, uint256 amount, uint256 poapCount);
    event BadgeMinted(address indexed user, uint256 indexed badgeId, BadgeType badgeType);
    event RewardDistributed(address indexed user, uint256 amount, string reason);
    
    constructor(
        address _rewardToken,
        address _poapContract,
        address _eventFactoryContract
    ) ERC721("Luma Incentive Badges", "LIB") {
        rewardToken = _rewardToken;
        poapContract = _poapContract;
        eventFactoryContract = _eventFactoryContract;
    }
    
    modifier onlyAuthorized() {
        require(
            msg.sender == poapContract || 
            msg.sender == eventFactoryContract || 
            msg.sender == owner(),
            "Not authorized"
        );
        _;
    }
    
    /**
     * @dev Claim early bird reward for first 10 users
     */
    function claimEarlyBirdReward() external nonReentrant {
        require(earlyBirdCount < earlyBirdLimit, "Early bird limit reached");
        require(!hasClaimedEarlyBird[msg.sender], "Already claimed early bird reward");
        
        hasClaimedEarlyBird[msg.sender] = true;
        earlyBirdCount++;
        
        userStats[msg.sender].isEarlyBird = true;
        userStats[msg.sender].totalRewards += earlyBirdReward;
        
        // Mint early bird badge
        uint256 badgeId = _mintBadge(msg.sender, BadgeType.EarlyBird, "Early Bird - First 10 Users");
        
        // Distribute reward
        _distributeReward(msg.sender, earlyBirdReward);
        
        emit EarlyBirdRewardClaimed(msg.sender, earlyBirdReward);
    }
    
    /**
     * @dev Register a referral and distribute rewards
     */
    function registerReferral(address referred, address referrer) external onlyAuthorized {
        require(referred != referrer, "Cannot refer yourself");
        require(referrers[referred] == address(0), "User already has a referrer");
        require(referrer != address(0), "Invalid referrer");
        
        referrers[referred] = referrer;
        referrals[referrer].push(referred);
        userStats[referrer].referralCount++;
        
        // Reward the referrer
        userStats[referrer].totalRewards += referralReward;
        _distributeReward(referrer, referralReward);
        
        // Mint referrer badge if first referral
        if (userStats[referrer].referralCount == 1) {
            _mintBadge(referrer, BadgeType.Referrer, "First Successful Referral");
        }
        
        // Mint super referrer badge for 5+ referrals
        if (userStats[referrer].referralCount == 5) {
            _mintBadge(referrer, BadgeType.SuperFan, "Super Referrer - 5+ Referrals");
        }
        
        emit ReferralRewardClaimed(referrer, referred, referralReward);
    }
    
    /**
     * @dev Update user stats when they attend an event
     */
    function updateEventAttendance(address user, uint256 eventId) external onlyAuthorized {
        userStats[user].eventsAttended++;
        
        // Loyalty rewards based on POAPs
        uint256 poapCount = userStats[user].eventsAttended;
        
        if (poapCount % 5 == 0) { // Every 5 events
            uint256 reward = loyaltyReward * (poapCount / 5);
            userStats[user].totalRewards += reward;
            _distributeReward(user, reward);
            
            emit LoyaltyRewardClaimed(user, reward, poapCount);
        }
        
        // Mint loyalty badges
        if (poapCount == 5) {
            _mintBadge(user, BadgeType.Loyal, "Loyal Attendee - 5 Events");
        } else if (poapCount == 10) {
            _mintBadge(user, BadgeType.SuperFan, "Super Fan - 10 Events");
        }
    }
    
    /**
     * @dev Update user stats when they create an event
     */
    function updateEventCreation(address creator) external onlyAuthorized {
        userStats[creator].eventsCreated++;
        
        // First event creation badge
        if (userStats[creator].eventsCreated == 1) {
            _mintBadge(creator, BadgeType.EventCreator, "Event Creator - First Event");
        }
        
        // Prolific creator badge
        if (userStats[creator].eventsCreated == 5) {
            _mintBadge(creator, BadgeType.SuperFan, "Prolific Creator - 5 Events");
        }
    }
    
    /**
     * @dev Mint a badge NFT
     */
    function _mintBadge(address to, BadgeType badgeType, string memory metadata) 
        internal 
        returns (uint256) 
    {
        uint256 badgeId = _nextBadgeId++;
        
        _safeMint(to, badgeId);
        
        badges[badgeId] = Badge({
            badgeType: badgeType,
            timestamp: block.timestamp,
            metadata: metadata,
            isActive: true
        });
        
        userStats[to].badges.push(badgeId);
        
        // Set token URI based on badge type
        string memory uri = _getBadgeURI(badgeType);
        _setTokenURI(badgeId, uri);
        
        emit BadgeMinted(to, badgeId, badgeType);
        
        return badgeId;
    }
    
    /**
     * @dev Distribute reward tokens
     */
    function _distributeReward(address to, uint256 amount) internal {
        if (rewardToken == address(0)) {
            // Distribute ETH
            require(address(this).balance >= amount, "Insufficient contract balance");
            payable(to).transfer(amount);
        } else {
            // Distribute ERC20 tokens
            IERC20(rewardToken).transfer(to, amount);
        }
        
        emit RewardDistributed(to, amount, "Incentive reward");
    }
    
    /**
     * @dev Get badge URI based on type
     */
    function _getBadgeURI(BadgeType badgeType) internal pure returns (string memory) {
        if (badgeType == BadgeType.EarlyBird) {
            return "https://api.lumaclone.com/badges/early-bird.json";
        } else if (badgeType == BadgeType.Referrer) {
            return "https://api.lumaclone.com/badges/referrer.json";
        } else if (badgeType == BadgeType.SuperFan) {
            return "https://api.lumaclone.com/badges/super-fan.json";
        } else if (badgeType == BadgeType.EventCreator) {
            return "https://api.lumaclone.com/badges/event-creator.json";
        } else if (badgeType == BadgeType.Loyal) {
            return "https://api.lumaclone.com/badges/loyal.json";
        }
        return "";
    }
    
    /**
     * @dev Get user statistics
     */
    function getUserStats(address user) external view returns (UserStats memory) {
        return userStats[user];
    }
    
    /**
     * @dev Get user's badges
     */
    function getUserBadges(address user) external view returns (uint256[] memory) {
        return userStats[user].badges;
    }
    
    /**
     * @dev Get referrals for a user
     */
    function getUserReferrals(address user) external view returns (address[] memory) {
        return referrals[user];
    }
    
    /**
     * @dev Check if user is eligible for early bird reward
     */
    function isEligibleForEarlyBird(address user) external view returns (bool) {
        return !hasClaimedEarlyBird[user] && earlyBirdCount < earlyBirdLimit;
    }
    
    /**
     * @dev Admin function to distribute custom rewards
     */
    function distributeCustomReward(address to, uint256 amount, string memory reason) 
        external 
        onlyOwner 
    {
        userStats[to].totalRewards += amount;
        _distributeReward(to, amount);
        emit RewardDistributed(to, amount, reason);
    }
    
    /**
     * @dev Update reward amounts
     */
    function updateRewardAmounts(
        uint256 _earlyBirdReward,
        uint256 _referralReward,
        uint256 _loyaltyReward
    ) external onlyOwner {
        earlyBirdReward = _earlyBirdReward;
        referralReward = _referralReward;
        loyaltyReward = _loyaltyReward;
    }
    
    /**
     * @dev Update early bird limit
     */
    function updateEarlyBirdLimit(uint256 newLimit) external onlyOwner {
        require(newLimit >= earlyBirdCount, "Limit cannot be less than current count");
        earlyBirdLimit = newLimit;
    }
    
    /**
     * @dev Withdraw contract funds (only owner)
     */
    function withdraw() external onlyOwner {
        uint256 balance = address(this).balance;
        require(balance > 0, "No funds to withdraw");
        payable(owner()).transfer(balance);
    }
    
    /**
     * @dev Receive ETH for rewards
     */
    receive() external payable {}
    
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