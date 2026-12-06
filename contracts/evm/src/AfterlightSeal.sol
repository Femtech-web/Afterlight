// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IDomainBinding {
    function bind(string calldata name, address container, uint256 months) external payable;
}

/// @title AfterlightSeal
/// @notice Permanent holder of one TapeOut circuit NFT. Once the NFT arrives, nobody can change or remove the files
/// in its container, because SiteRegistry only accepts writes from the holder or its operators and this contract has
/// no way to write, appoint an operator, execute through the container, or transfer the NFT. Anyone can keep the
/// container's on-chain name paid. The package manifest's SHA-256 is fixed at deployment, so readers can detect a
/// changed file even if the site store itself were upgraded. The Lifeboat index (its head data contract and SHA-256)
/// is fixed too: it lists the immutable chunk contracts holding every file, so the original bytes stay retrievable
/// with eth_getCode alone even if SiteRegistry, the container, names or gateways change or disappear.
contract AfterlightSeal {
    IDomainBinding public immutable binding;
    address public immutable processor;
    uint256 public immutable circuitId;
    address public immutable container;
    bytes32 public immutable manifestSha256;
    address public immutable lifeboat;
    bytes32 public immutable lifeboatSha256;
    string public name;

    error WrongToken();

    constructor(
        IDomainBinding _binding,
        address _processor,
        uint256 _circuitId,
        address _container,
        string memory _name,
        bytes32 _manifestSha256,
        address _lifeboat,
        bytes32 _lifeboatSha256
    ) {
        binding = _binding;
        processor = _processor;
        circuitId = _circuitId;
        container = _container;
        name = _name;
        manifestSha256 = _manifestSha256;
        lifeboat = _lifeboat;
        lifeboatSha256 = _lifeboatSha256;
    }

    function renew(uint256 months) external payable {
        binding.bind{value: msg.value}(name, container, months);
    }

    function onERC721Received(address, address, uint256 tokenId, bytes calldata) external view returns (bytes4) {
        if (msg.sender != processor || tokenId != circuitId) revert WrongToken();
        return this.onERC721Received.selector;
    }
}
