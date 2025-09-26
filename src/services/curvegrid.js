const axios = require('axios');
const { ethers } = require('ethers');

class CurvegridService {
  constructor() {
    this.apiUrl = process.env.CURVEGRID_API_URL;
    this.apiKey = process.env.CURVEGRID_API_KEY;
    this.projectId = process.env.CURVEGRID_PROJECT_ID;
    this.network = process.env.CURVEGRID_NETWORK || 'base-testnet';
    
    this.client = axios.create({
      baseURL: this.apiUrl,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      timeout: 30000
    });

    // Contract addresses (will be set after deployment)
    this.contracts = {
      eventFactory: process.env.EVENT_FACTORY_CONTRACT,
      nftTicket: process.env.NFT_TICKET_CONTRACT,
      poap: process.env.POAP_CONTRACT,
      incentive: process.env.INCENTIVE_CONTRACT
    };
  }

  /**
   * Deploy a smart contract via Curvegrid
   */
  async deployContract(contractName, constructorArgs = [], contractCode = null) {
    try {
      const response = await this.client.post(`/projects/${this.projectId}/contracts`, {
        name: contractName,
        network: this.network,
        constructor_args: constructorArgs,
        contract_code: contractCode,
        auto_deploy: true
      });

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Deploy contract error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Call a contract method (read-only)
   */
  async callContract(contractAddress, methodName, args = [], abi = null) {
    try {
      const response = await this.client.post(`/projects/${this.projectId}/contracts/${contractAddress}/methods/${methodName}/call`, {
        args,
        network: this.network,
        abi
      });

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Call contract error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Send a transaction to a contract method
   */
  async sendTransaction(contractAddress, methodName, args = [], value = '0', gasLimit = null) {
    try {
      const payload = {
        args,
        network: this.network,
        value,
        gas_limit: gasLimit
      };

      const response = await this.client.post(`/projects/${this.projectId}/contracts/${contractAddress}/methods/${methodName}/send`, payload);

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Send transaction error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Get transaction status
   */
  async getTransactionStatus(transactionHash) {
    try {
      const response = await this.client.get(`/projects/${this.projectId}/transactions/${transactionHash}`, {
        params: { network: this.network }
      });

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Get transaction status error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Create a new event on the blockchain
   */
  async createEvent(eventData) {
    try {
      const {
        title,
        description,
        imageUri,
        startTime,
        endTime,
        ticketPrice,
        maxAttendees,
        isPublic,
        venue,
        tags
      } = eventData;

      // Convert timestamps to Unix timestamps
      const startTimestamp = Math.floor(new Date(startTime).getTime() / 1000);
      const endTimestamp = Math.floor(new Date(endTime).getTime() / 1000);
      
      // Convert price to Wei if in ETH
      const priceInWei = ethers.utils.parseEther(ticketPrice.toString()).toString();

      const args = [
        title,
        description,
        imageUri,
        startTimestamp,
        endTimestamp,
        priceInWei,
        maxAttendees,
        isPublic,
        venue,
        tags
      ];

      const result = await this.sendTransaction(
        this.contracts.eventFactory,
        'createEvent',
        args
      );

      return result;
    } catch (error) {
      console.error('Create event error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Purchase a ticket for an event
   */
  async purchaseTicket(eventId, tokenUri, ticketPrice) {
    try {
      const priceInWei = ethers.utils.parseEther(ticketPrice.toString()).toString();

      const result = await this.sendTransaction(
        this.contracts.eventFactory,
        'purchaseTicket',
        [eventId, tokenUri],
        priceInWei
      );

      return result;
    } catch (error) {
      console.error('Purchase ticket error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Mint a POAP for event attendance
   */
  async mintPOAP(recipient, eventId, eventName, venue, tokenUri) {
    try {
      const args = [
        recipient,
        eventId,
        eventName,
        venue,
        tokenUri
      ];

      const result = await this.sendTransaction(
        this.contracts.poap,
        'mintPOAP',
        args
      );

      return result;
    } catch (error) {
      console.error('Mint POAP error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Claim early bird reward
   */
  async claimEarlyBirdReward(userAddress) {
    try {
      const result = await this.sendTransaction(
        this.contracts.incentive,
        'claimEarlyBirdReward',
        [],
        '0'
      );

      return result;
    } catch (error) {
      console.error('Claim early bird reward error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Register a referral
   */
  async registerReferral(referred, referrer) {
    try {
      const args = [referred, referrer];

      const result = await this.sendTransaction(
        this.contracts.incentive,
        'registerReferral',
        args
      );

      return result;
    } catch (error) {
      console.error('Register referral error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get user's NFT tickets
   */
  async getUserTickets(userAddress, contractAddress) {
    try {
      const result = await this.callContract(
        contractAddress,
        'getUserTickets',
        [userAddress]
      );

      return result;
    } catch (error) {
      console.error('Get user tickets error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get user's POAPs
   */
  async getUserPOAPs(userAddress) {
    try {
      const result = await this.callContract(
        this.contracts.poap,
        'getUserPOAPs',
        [userAddress]
      );

      return result;
    } catch (error) {
      console.error('Get user POAPs error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get user's incentive stats
   */
  async getUserStats(userAddress) {
    try {
      const result = await this.callContract(
        this.contracts.incentive,
        'getUserStats',
        [userAddress]
      );

      return result;
    } catch (error) {
      console.error('Get user stats error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get event details from blockchain
   */
  async getEvent(eventId) {
    try {
      const result = await this.callContract(
        this.contracts.eventFactory,
        'getEvent',
        [eventId]
      );

      return result;
    } catch (error) {
      console.error('Get event error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Check if user is eligible for early bird reward
   */
  async isEligibleForEarlyBird(userAddress) {
    try {
      const result = await this.callContract(
        this.contracts.incentive,
        'isEligibleForEarlyBird',
        [userAddress]
      );

      return result;
    } catch (error) {
      console.error('Check early bird eligibility error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get contract events (logs)
   */
  async getContractEvents(contractAddress, eventName, fromBlock = 'latest', toBlock = 'latest') {
    try {
      const response = await this.client.get(`/projects/${this.projectId}/contracts/${contractAddress}/events`, {
        params: {
          network: this.network,
          event_name: eventName,
          from_block: fromBlock,
          to_block: toBlock
        }
      });

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Get contract events error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Setup webhook for contract events
   */
  async setupWebhook(contractAddress, eventName, webhookUrl) {
    try {
      const response = await this.client.post(`/projects/${this.projectId}/webhooks`, {
        contract_address: contractAddress,
        event_name: eventName,
        webhook_url: webhookUrl,
        network: this.network,
        active: true
      });

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Setup webhook error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Get gas price estimate
   */
  async getGasPrice() {
    try {
      const response = await this.client.get(`/networks/${this.network}/gas-price`);

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Get gas price error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  /**
   * Estimate gas for transaction
   */
  async estimateGas(contractAddress, methodName, args = [], value = '0') {
    try {
      const response = await this.client.post(`/projects/${this.projectId}/contracts/${contractAddress}/methods/${methodName}/estimate-gas`, {
        args,
        network: this.network,
        value
      });

      return {
        success: true,
        data: response.data
      };
    } catch (error) {
      console.error('Estimate gas error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }
}

module.exports = new CurvegridService();