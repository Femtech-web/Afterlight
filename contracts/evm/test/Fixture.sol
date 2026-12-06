// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

interface IFactory {
    function createCPU(string calldata name, string calldata symbol, string calldata story, uint256 supplyCap, uint256 mintPrice) external payable returns (address);
    function cpuCount() external view returns (uint256);
    function cpuAt(uint256) external view returns (address);
    function deployFee() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function bem() external view returns (address);
}

interface IProcessor {
    function transistors() external view returns (address);
    function TAPEOUT_FEE() external view returns (uint256);
    function tapeout(bytes calldata netlist, uint32 nIn, uint32 nOut) external payable returns (uint256);
    function name() external view returns (string memory);
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
    function ownerOf(uint256 id) external view returns (address);
    function transferFrom(address from, address to, uint256 id) external;
    function safeTransferFrom(address from, address to, uint256 id) external;
    function approve(address to, uint256 id) external;
}

interface ITransistors {
    function NAND() external view returns (uint256);
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function mint(uint256 id, uint256 amount) external;
    function balanceOf(address, uint256) external view returns (uint256);
    function creator() external view returns (address);
    function supplyCap() external view returns (uint256);
    function minted() external view returns (uint256);
}

interface IOpener {
    function FEE() external view returns (uint256);
    function open(address circuits, uint256 tokenId) external payable returns (address);
}

interface ISiteRegistry {
    function putFile(address container, string calldata path, string calldata contentType, bytes32 sha256Hash, bytes calldata data) external;
    function appendChunk(address container, string calldata path, uint256 expectIndex, bytes calldata data) external;
    function removeFile(address container, string calldata path) external;
    function setFallback(address container, string calldata path) external;
    function setOperator(address container, address op, uint256 ttl) external;
    function fileInfo(address container, string calldata path) external view returns (uint32, string memory, bytes32, uint40, uint256);
    function chunksOf(address container, string calldata path) external view returns (address[] memory);
}

interface IBinding {
    function bind(string calldata name, address container, uint256 months) external payable;
    function containerPaidUntil(address container) external view returns (uint40);
}

/// Afterlight's own TapeOut identity on an X Layer mainnet fork: processor (supply cap 1), carrier circuit, container,
/// name, and a two-chunk index.html, created exactly as scripts/deploy/xlayer.ts does.
abstract contract OwnCircuitFixture is Test {
    IFactory constant FACTORY = IFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IOpener constant OPENER = IOpener(0x536adD8F30f03b69f6fbF29d425A816A0dC50106);
    ISiteRegistry constant SR = ISiteRegistry(0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6);
    IBinding constant DB = IBinding(0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9);
    bytes constant CARRIER = hex"00000002000002";

    IProcessor cpu;
    uint256 id;
    address container;
    uint256 cpuNumber;
    bytes page;

    function _ownCircuit(address publisher) internal {
        IERC20 bem = IERC20(FACTORY.bem());
        deal(address(bem), publisher, 2e7);
        vm.deal(publisher, 1 ether);
        vm.startPrank(publisher);
        bem.approve(address(FACTORY), FACTORY.deployFee());
        FACTORY.createCPU("Afterlight", "AFTERLIGHT", "Recovery that outlives the infrastructure.", 1, 0);
        cpuNumber = FACTORY.cpuCount() - 1;
        cpu = IProcessor(FACTORY.cpuAt(cpuNumber));
        ITransistors t = ITransistors(cpu.transistors());
        bem.approve(address(t), t.mintPrice() + t.protocolFee());
        t.mint(t.NAND(), 1);
        id = cpu.tapeout{value: cpu.TAPEOUT_FEE()}(CARRIER, 1, 1);
        container = OPENER.open{value: OPENER.FEE()}(address(cpu), id);
        DB.bind(_name(), container, 119);
        page = new bytes(30_000);
        for (uint256 i; i < page.length; i++) page[i] = bytes1(uint8(i * 7 + 3));
        SR.putFile(container, "index.html", "text/html", sha256(page), _slice(page, 0, 24_000));
        SR.appendChunk(container, "index.html", 1, _slice(page, 24_000, page.length));
        vm.stopPrank();
    }

    function _name() internal view returns (string memory) {
        return string.concat(vm.toString(id), ".2.", vm.toString(cpuNumber), ".tape");
    }

    function _slice(bytes memory b, uint256 from, uint256 to) internal pure returns (bytes memory out) {
        out = new bytes(to - from);
        for (uint256 i; i < out.length; i++) out[i] = b[from + i];
    }

    /// What the Lifeboat reader does: concatenate each chunk contract's code after its leading STOP.
    function _readChunks(address[] memory chunks) internal view returns (bytes memory out) {
        for (uint256 i; i < chunks.length; i++) {
            bytes memory code = chunks[i].code;
            assertEq(uint8(code[0]), 0, "chunk code must start with STOP");
            out = bytes.concat(out, _slice(code, 1, code.length));
        }
    }
}
