// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {AfterlightSeal, IDomainBinding} from "../src/AfterlightSeal.sol";

interface ISiteRegistry {
    function putFile(address container, string calldata path, string calldata contentType, bytes32 sha256Hash, bytes calldata data) external;
    function appendChunk(address container, string calldata path, uint256 expectIndex, bytes calldata data) external;
    function removeFile(address container, string calldata path) external;
    function setFallback(address container, string calldata path) external;
    function setOperator(address container, address op, uint256 ttl) external;
    function fileInfo(address container, string calldata path) external view returns (uint32, string memory, bytes32, uint40, uint256);
}

interface IERC721 {
    function ownerOf(uint256 id) external view returns (address);
    function transferFrom(address from, address to, uint256 id) external;
    function safeTransferFrom(address from, address to, uint256 id) external;
    function approve(address to, uint256 id) external;
    function setApprovalForAll(address op, bool approved) external;
}

interface IERC6551Account {
    function execute(address to, uint256 value, bytes calldata data, uint8 operation) external payable returns (bytes memory);
    function executeBatch(address[] calldata to, uint256[] calldata value, bytes[] calldata data) external payable;
}

interface IBinding is IDomainBinding {
    function containerPaidUntil(address container) external view returns (uint40);
}

/// X Layer mainnet fork. Fixture: circuit #15 on OrderGuard and its live DeWEB site (Fusebox's), used read-only on a fork.
contract AfterlightSealForkTest is Test {
    ISiteRegistry constant SR = ISiteRegistry(0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6);
    IBinding constant DB = IBinding(0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9);
    IERC721 constant CPU = IERC721(0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355);
    address constant CONTAINER = 0x7af0647557909b07E0D92C4a8F63396120F8BDB3;
    uint256 constant ID = 15;
    bytes32 constant MANIFEST = keccak256("afterlight manifest fixture");
    address constant OPERATOR = address(0x0FE0);
    address constant STRANGER = address(0xBEEF);
    bytes4 constant NOT_OWNER = 0x30cd7471;

    AfterlightSeal seal;
    address holder;
    bytes32 hashBefore;
    uint256 chunksBefore;

    function setUp() public {
        vm.createSelectFork("xlayer");
        holder = CPU.ownerOf(ID);
        seal = new AfterlightSeal(DB, address(CPU), ID, CONTAINER, "15.2.272.tape", MANIFEST);
        (, , hashBefore, , chunksBefore) = SR.fileInfo(CONTAINER, "index.html");
    }

    function _seal() internal {
        vm.prank(holder);
        CPU.safeTransferFrom(holder, address(seal), ID);
    }

    function _assertUntouched() internal view {
        (, , bytes32 h, , uint256 c) = SR.fileInfo(CONTAINER, "index.html");
        assertEq(h, hashBefore);
        assertEq(c, chunksBefore);
    }

    function _tryAllWrites(address who) internal {
        vm.startPrank(who);
        vm.expectRevert(NOT_OWNER);
        SR.putFile(CONTAINER, "index.html", "text/plain", bytes32(uint256(1)), hex"01");
        vm.expectRevert(NOT_OWNER);
        SR.appendChunk(CONTAINER, "index.html", chunksBefore, hex"01");
        vm.expectRevert(NOT_OWNER);
        SR.removeFile(CONTAINER, "index.html");
        vm.expectRevert(NOT_OWNER);
        SR.setFallback(CONTAINER, "index.html");
        vm.expectRevert(NOT_OWNER);
        SR.setOperator(CONTAINER, who, 30 days);
        vm.stopPrank();
    }

    function test_sealHoldsCircuitAndPinsManifest() public {
        _seal();
        assertEq(CPU.ownerOf(ID), address(seal));
        assertEq(seal.manifestSha256(), MANIFEST);
        assertEq(seal.container(), CONTAINER);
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
        vm.prank(CONTAINER);
        SR.putFile(CONTAINER, "container-wrote-this.txt", "text/plain", bytes32(0), hex"01");
        (, , , , uint256 c) = SR.fileInfo(CONTAINER, "container-wrote-this.txt");
        assertEq(c, 1);
    }

    function test_nobodyCanExecuteThroughTheContainer() public {
        _seal();
        bytes memory call = abi.encodeCall(ISiteRegistry.removeFile, (CONTAINER, "index.html"));
        for (uint256 i; i < 2; i++) {
            vm.prank(i == 0 ? holder : STRANGER);
            vm.expectRevert();
            IERC6551Account(CONTAINER).execute(address(SR), 0, call, 0);
        }
        _assertUntouched();
    }

    function test_nobodyCanBatchOrDelegateThroughTheContainer() public {
        _seal();
        address[] memory to = new address[](1);
        uint256[] memory value = new uint256[](1);
        bytes[] memory data = new bytes[](1);
        to[0] = address(SR);
        data[0] = abi.encodeCall(ISiteRegistry.removeFile, (CONTAINER, "index.html"));
        for (uint256 i; i < 2; i++) {
            address who = i == 0 ? holder : STRANGER;
            vm.prank(who);
            vm.expectRevert();
            IERC6551Account(CONTAINER).executeBatch(to, value, data);
            for (uint8 op = 1; op < 4; op++) {
                vm.prank(who);
                vm.expectRevert();
                IERC6551Account(CONTAINER).execute(address(SR), 0, data[0], op);
            }
        }
        _assertUntouched();
    }

    function test_nftCannotLeaveTheSeal() public {
        vm.prank(holder);
        CPU.approve(STRANGER, ID);
        _seal();
        vm.prank(STRANGER);
        vm.expectRevert();
        CPU.transferFrom(address(seal), STRANGER, ID);
        vm.prank(holder);
        vm.expectRevert();
        CPU.transferFrom(address(seal), holder, ID);
        assertEq(CPU.ownerOf(ID), address(seal));
    }

    function test_operatorAppointedBeforeSealingLosesAccess() public {
        vm.prank(holder);
        SR.setOperator(CONTAINER, OPERATOR, 30 days);
        vm.prank(OPERATOR);
        SR.putFile(CONTAINER, "operator-wrote-this.txt", "text/plain", bytes32(0), hex"01");
        _seal();
        _tryAllWrites(OPERATOR);
        _assertUntouched();
    }

    function test_revokedOperatorCannotWriteAfterSealing() public {
        vm.startPrank(holder);
        SR.setOperator(CONTAINER, OPERATOR, 30 days);
        SR.setOperator(CONTAINER, OPERATOR, 0);
        vm.stopPrank();
        _seal();
        _tryAllWrites(OPERATOR);
        _assertUntouched();
    }

    function test_operatorExpiresWithin30Days() public {
        vm.prank(holder);
        SR.setOperator(CONTAINER, OPERATOR, 30 days);
        _seal();
        vm.warp(block.timestamp + 30 days + 1);
        _tryAllWrites(OPERATOR);
    }

    function test_anyoneCanRenewTheName() public {
        _seal();
        uint40 paid = DB.containerPaidUntil(CONTAINER);
        vm.warp(block.timestamp + 90 days);
        vm.prank(STRANGER);
        seal.renew(2);
        assertGt(DB.containerPaidUntil(CONTAINER), paid);
    }

    function test_rejectsOtherTokens() public {
        vm.expectRevert(AfterlightSeal.WrongToken.selector);
        seal.onERC721Received(holder, holder, ID, "");
        vm.prank(address(CPU));
        vm.expectRevert(AfterlightSeal.WrongToken.selector);
        seal.onERC721Received(holder, holder, ID + 1, "");
    }
}
