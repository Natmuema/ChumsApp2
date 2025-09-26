const { ethers } = require("hardhat");
const fs = require('fs');
const path = require('path');

async function main() {
  const [deployer] = await ethers.getSigners();
  
  console.log("Deploying contracts with the account:", deployer.address);
  console.log("Account balance:", (await deployer.getBalance()).toString());

  const network = await ethers.provider.getNetwork();
  console.log("Network:", network.name, "Chain ID:", network.chainId);

  // Deploy contracts in order
  console.log("\n📜 Deploying Smart Contracts...");

  // 1. Deploy POAP Contract
  console.log("1. Deploying POAP Contract...");
  const POAP = await ethers.getContractFactory("POAP");
  const poap = await POAP.deploy(deployer.address); // Temporary event factory address
  await poap.deployed();
  console.log("✅ POAP deployed to:", poap.address);

  // 2. Deploy Incentive Contract
  console.log("2. Deploying Incentive Contract...");
  const IncentiveContract = await ethers.getContractFactory("IncentiveContract");
  const incentive = await IncentiveContract.deploy(
    ethers.constants.AddressZero, // No reward token (use ETH)
    poap.address,
    deployer.address // Temporary event factory address
  );
  await incentive.deployed();
  console.log("✅ Incentive Contract deployed to:", incentive.address);

  // 3. Deploy Event Factory
  console.log("3. Deploying Event Factory...");
  const EventFactory = await ethers.getContractFactory("EventFactory");
  const eventFactory = await EventFactory.deploy(deployer.address); // Fee recipient
  await eventFactory.deployed();
  console.log("✅ Event Factory deployed to:", eventFactory.address);

  // 4. Update contract addresses
  console.log("\n🔄 Updating contract references...");
  
  // Update POAP contract with correct event factory address
  await poap.updateEventFactoryContract(eventFactory.address);
  console.log("✅ POAP updated with Event Factory address");

  // Update Incentive contract with correct event factory address
  // Note: This would require adding an update function to the contract
  console.log("⚠️  Incentive contract event factory address needs manual update");

  // 5. Fund Incentive Contract with ETH for rewards
  console.log("\n💰 Funding Incentive Contract...");
  const fundAmount = ethers.utils.parseEther("1.0"); // 1 ETH
  await deployer.sendTransaction({
    to: incentive.address,
    value: fundAmount
  });
  console.log("✅ Incentive Contract funded with 1 ETH");

  // 6. Save deployment addresses
  const deploymentData = {
    network: network.name,
    chainId: network.chainId,
    deployer: deployer.address,
    contracts: {
      EventFactory: eventFactory.address,
      POAP: poap.address,
      IncentiveContract: incentive.address
    },
    deployedAt: new Date().toISOString(),
    transactionHashes: {
      EventFactory: eventFactory.deployTransaction.hash,
      POAP: poap.deployTransaction.hash,
      IncentiveContract: incentive.deployTransaction.hash
    }
  };

  const deploymentPath = path.join(__dirname, '../deployments', `${network.name}.json`);
  fs.mkdirSync(path.dirname(deploymentPath), { recursive: true });
  fs.writeFileSync(deploymentPath, JSON.stringify(deploymentData, null, 2));

  // 7. Update environment variables
  console.log("\n📝 Updating environment variables...");
  const envPath = path.join(__dirname, '../.env');
  let envContent = '';
  
  try {
    envContent = fs.readFileSync(envPath, 'utf8');
  } catch (error) {
    console.log("Creating new .env file...");
  }

  // Update contract addresses in env
  const contractUpdates = {
    'EVENT_FACTORY_CONTRACT': eventFactory.address,
    'POAP_CONTRACT': poap.address,
    'INCENTIVE_CONTRACT': incentive.address
  };

  Object.entries(contractUpdates).forEach(([key, value]) => {
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (envContent.match(regex)) {
      envContent = envContent.replace(regex, `${key}=${value}`);
    } else {
      envContent += `\n${key}=${value}`;
    }
  });

  fs.writeFileSync(envPath, envContent);

  // 8. Verify contracts (if on testnet/mainnet)
  if (network.name !== 'hardhat' && network.name !== 'localhost') {
    console.log("\n🔍 Verifying contracts...");
    console.log("Run the following commands to verify:");
    console.log(`npx hardhat verify --network ${network.name} ${eventFactory.address} "${deployer.address}"`);
    console.log(`npx hardhat verify --network ${network.name} ${poap.address} "${eventFactory.address}"`);
    console.log(`npx hardhat verify --network ${network.name} ${incentive.address} "${ethers.constants.AddressZero}" "${poap.address}" "${eventFactory.address}"`);
  }

  console.log("\n🎉 Deployment Summary:");
  console.log("=====================================");
  console.log("Network:", network.name);
  console.log("Deployer:", deployer.address);
  console.log("Event Factory:", eventFactory.address);
  console.log("POAP Contract:", poap.address);
  console.log("Incentive Contract:", incentive.address);
  console.log("Deployment file:", deploymentPath);
  console.log("=====================================");
  console.log("\n✅ Deployment completed successfully!");
  
  console.log("\n📋 Next Steps:");
  console.log("1. Update your Curvegrid MultiBaas project with these contract addresses");
  console.log("2. Configure webhooks for contract events");
  console.log("3. Test the contracts on the frontend");
  console.log("4. Set up monitoring and alerts");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Deployment failed:", error);
    process.exit(1);
  });