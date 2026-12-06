// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AfterlightSeal, IDomainBinding} from "../src/AfterlightSeal.sol";
import {OwnCircuitFixture, ISiteRegistry} from "./Fixture.sol";

interface IERC6551Account {
    function execute(address to, uint256 value, bytes calldata data, uint8 operation) external payable returns (bytes memory);
    function executeBatch(address[] calldata to, uint256[] calldata value, bytes[] calldata data) external payable;
}

/// X Layer mainnet fork, on Afterlight's own processor, circuit and container (see OwnCircuitFixture).
contract AfterlightSealForkTest is OwnCircuitFixture {
    bytes32 constant MANIFEST = keccak256("afterlight manifest fixture");
    address constant LIFEBOAT = address(0x11FEB0A7);
    bytes32 constant LIFEBOAT_SHA = keccak256("afterlight lifeboat fixture");
    address constant OPERATOR = address(0x0FE0);
    address constant STRANGER = address(0xBEEF);
    bytes4 constant NOT_OWNER = 0x30cd7471;

    AfterlightSeal seal;
    address holder;
    bytes32 hashBefore;
    uint256 chunksBefore;

    function setUp() public {
        vm.createSelectFork("xlayer");
        holder = address(0xA17e4119);
        _ownCircuit(holder);
        seal = new AfterlightSeal(IDomainBinding(address(DB)), address(cpu), id, container, _name(), MANIFEST, LIFEBOAT, LIFEBOAT_SHA);
        (, , hashBefore, , chunksBefore) = SR.fileInfo(container, "index.html");
    }

    function _seal() internal {
        vm.prank(holder);
        cpu.safeTransferFrom(holder, address(seal), id);
    }

    function _assertUntouched() internal view {
        (, , bytes32 h, , uint256 c) = SR.fileInfo(container, "index.html");
        assertEq(h, hashBefore);
        assertEq(c, chunksBefore);
    }

    function _tryAllWrites(address who) internal {
        vm.startPrank(who);
        vm.expectRevert(NOT_OWNER);
        SR.putFile(container, "index.html", "text/plain", bytes32(uint256(1)), hex"01");
        vm.expectRevert(NOT_OWNER);
        SR.appendChunk(container, "index.html", chunksBefore, hex"01");
        vm.expectRevert(NOT_OWNER);
        SR.removeFile(container, "index.html");
        vm.expectRevert(NOT_OWNER);
        SR.setFallback(container, "index.html");
        vm.expectRevert(NOT_OWNER);
        SR.setOperator(container, who, 30 days);
        vm.stopPrank();
    }

    function test_sealHoldsCircuitAndPinsManifest() public {
        _seal();
        assertEq(cpu.ownerOf(id), address(seal));
        assertEq(seal.manifestSha256(), MANIFEST);
        assertEq(seal.container(), container);
        assertEq(seal.lifeboat(), LIFEBOAT);
        assertEq(seal.lifeboatSha256(), LIFEBOAT_SHA);
    }

    function test_formerHolderCannotWriteAnything() public {
        _seal();
        _tryAllWrites(holder);
        _assertUntouched();
    }

    function test_strangerCannotWriteAnything() public {
        _seal();
        _tryAllWrites(STRANGER);
        _assertUntouched();
    }

    /// SiteRegistry accepts writes from the container account itself; the seal is safe only because nobody can make
    /// the container call (see test_nobodyCanExecuteThroughTheContainer). This pins that registry rule.
    function test_registryAcceptsTheContainerItself() public {
        _seal();
        vm.prank(container);
        SR.putFile(container, "container-wrote-this.txt", "text/plain", bytes32(0), hex"01");
        (, , , , uint256 c) = SR.fileInfo(container, "container-wrote-this.txt");
        assertEq(c, 1);
    }

    function test_nobodyCanExecuteThroughTheContainer() public {
        _seal();
        bytes memory call = abi.encodeCall(ISiteRegistry.removeFile, (container, "index.html"));
        for (uint256 i; i < 2; i++) {
            vm.prank(i == 0 ? holder : STRANGER);
            vm.expectRevert();
            IERC6551Account(container).execute(address(SR), 0, call, 0);
        }
        _assertUntouched();
    }

    function test_nobodyCanBatchOrDelegateThroughTheContainer() public {
        _seal();
        address[] memory to = new address[](1);
        uint256[] memory value = new uint256[](1);
        bytes[] memory data = new bytes[](1);
        to[0] = address(SR);
        data[0] = abi.encodeCall(ISiteRegistry.removeFile, (container, "index.html"));
        for (uint256 i; i < 2; i++) {
            address who = i == 0 ? holder : STRANGER;
            vm.prank(who);
            vm.expectRevert();
            IERC6551Account(container).executeBatch(to, value, data);
            for (uint8 op = 1; op < 4; op++) {
                vm.prank(who);
                vm.expectRevert();
                IERC6551Account(container).execute(address(SR), 0, data[0], op);
            }
        }
        _assertUntouched();
    }

    function test_nftCannotLeaveTheSeal() public {
        vm.prank(holder);
        cpu.approve(STRANGER, id);
        _seal();
        vm.prank(STRANGER);
        vm.expectRevert();
        cpu.transferFrom(address(seal), STRANGER, id);
        vm.prank(holder);
        vm.expectRevert();
        cpu.transferFrom(address(seal), holder, id);
        assertEq(cpu.ownerOf(id), address(seal));
    }

    function test_operatorAppointedBeforeSealingLosesAccess() public {
        vm.prank(holder);
        SR.setOperator(container, OPERATOR, 30 days);
        vm.prank(OPERATOR);
        SR.putFile(container, "operator-wrote-this.txt", "text/plain", bytes32(0), hex"01");
        _seal();
        _tryAllWrites(OPERATOR);
        _assertUntouched();
    }

    function test_revokedOperatorCannotWriteAfterSealing() public {
        vm.startPrank(holder);
        SR.setOperator(container, OPERATOR, 30 days);
        SR.setOperator(container, OPERATOR, 0);
        vm.stopPrank();
        _seal();
        _tryAllWrites(OPERATOR);
        _assertUntouched();
    }

    function test_operatorExpiresWithin30Days() public {
        vm.prank(holder);
        SR.setOperator(container, OPERATOR, 30 days);
        _seal();
        vm.warp(block.timestamp + 30 days + 1);
        _tryAllWrites(OPERATOR);
    }

    function test_anyoneCanRenewTheName() public {
        _seal();
        uint40 paid = DB.containerPaidUntil(container);
        vm.warp(block.timestamp + 90 days);
        vm.prank(STRANGER);
        seal.renew(2);
        assertGt(DB.containerPaidUntil(container), paid);
    }

    function test_rejectsOtherTokens() public {
        vm.expectRevert(AfterlightSeal.WrongToken.selector);
        seal.onERC721Received(holder, holder, id, "");
        vm.prank(address(cpu));
        vm.expectRevert(AfterlightSeal.WrongToken.selector);
        seal.onERC721Received(holder, holder, id + 1, "");
    }

    /// The Lifeboat premise, on chain: a file's chunk contracts are immutable. Even if the container (e.g. after a
    /// container-logic upgrade) rewrote or removed the file, and even if SiteRegistry lost its code entirely, the
    /// original bytes are still readable from the old chunk addresses.
    function test_lifeboatChunksOutliveRewriteRemovalAndRegistryLoss() public {
        address[] memory chunks = SR.chunksOf(container, "index.html");
        assertEq(chunks.length, 2);
        assertEq(keccak256(_readChunks(chunks)), keccak256(page));
        bytes32[] memory codeHashes = new bytes32[](chunks.length);
        for (uint256 i; i < chunks.length; i++) codeHashes[i] = chunks[i].codehash;
        _seal();

        vm.startPrank(container);
        SR.putFile(container, "index.html", "text/html", sha256(hex"0bad"), hex"0bad");
        address[] memory rewritten = SR.chunksOf(container, "index.html");
        SR.removeFile(container, "index.html");
        vm.stopPrank();
        assertTrue(rewritten[0] != chunks[0]);

        vm.etch(address(SR), "");
        for (uint256 i; i < chunks.length; i++) {
            assertEq(chunks[i].codehash, codeHashes[i]);
            (bool ok, bytes memory ret) = chunks[i].call(hex"deadbeef");
            assertTrue(ok);
            assertEq(ret.length, 0);
        }
        assertEq(sha256(_readChunks(chunks)), sha256(page));
    }
}
