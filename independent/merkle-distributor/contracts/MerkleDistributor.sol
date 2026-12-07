// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
}

// The 2020 Uniswap MerkleDistributor design: one immutable root, a claimed bitmap by index, anyone may submit
// a claim and the tokens always go to `account`. Proofs hash each pair in sorted order.
contract MerkleDistributor {
    address public immutable token;
    bytes32 public immutable merkleRoot;
    mapping(uint256 => uint256) private claimedBitMap;

    event Claimed(uint256 index, address account, uint256 amount);

    constructor(address token_, bytes32 merkleRoot_) {
        token = token_;
        merkleRoot = merkleRoot_;
    }

    function isClaimed(uint256 index) public view returns (bool) {
        uint256 mask = 1 << (index % 256);
        return claimedBitMap[index / 256] & mask == mask;
    }

    function claim(uint256 index, address account, uint256 amount, bytes32[] calldata merkleProof) external {
        require(!isClaimed(index), "MerkleDistributor: Drop already claimed.");
        bytes32 node = keccak256(abi.encodePacked(index, account, amount));
        require(_verify(merkleProof, node), "MerkleDistributor: Invalid proof.");
        claimedBitMap[index / 256] |= 1 << (index % 256);
        require(IERC20(token).transfer(account, amount), "MerkleDistributor: Transfer failed.");
        emit Claimed(index, account, amount);
    }

    function _verify(bytes32[] calldata proof, bytes32 leaf) private view returns (bool) {
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 p = proof[i];
            h = h <= p ? keccak256(abi.encodePacked(h, p)) : keccak256(abi.encodePacked(p, h));
        }
        return h == merkleRoot;
    }
}
