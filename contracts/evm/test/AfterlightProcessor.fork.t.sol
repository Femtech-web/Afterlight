// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20, IFactory, IProcessor, ITransistors, IOpener} from "./Fixture.sol";

/// Rehearses Afterlight's own TapeOut identity on an X Layer mainnet fork and logs every cost.
contract AfterlightProcessorForkTest is Test {
    IFactory constant FACTORY = IFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IOpener constant OPENER = IOpener(0x536adD8F30f03b69f6fbF29d425A816A0dC50106);
    address constant PUBLISHER = address(0xA17e4119);

    function test_ownProcessorCarrierCircuitAndContainer() public {
        vm.createSelectFork("xlayer");
        IERC20 bem = IERC20(FACTORY.bem());
        deal(address(bem), PUBLISHER, 1e8);
        vm.deal(PUBLISHER, 10 ether);
        console2.log("deployFee (BEM units, 8 decimals)", FACTORY.deployFee());
        console2.log("factory protocolFee", FACTORY.protocolFee());

        vm.startPrank(PUBLISHER);
        bem.approve(address(FACTORY), type(uint256).max);
        uint256 bem0 = bem.balanceOf(PUBLISHER);
        uint256 okb0 = PUBLISHER.balance;
        uint256 g0 = gasleft();
        address returned = FACTORY.createCPU("Afterlight", "AFTERLIGHT", "Recovery that outlives the infrastructure.", 1, 0);
        address cpu = FACTORY.cpuAt(FACTORY.cpuCount() - 1);
        console2.log("createCPU returned", returned);
        console2.log("cpuAt(last)", cpu);
        console2.log("createCPU gas", g0 - gasleft());
        console2.log("BEM spent", bem0 - bem.balanceOf(PUBLISHER));
        console2.log("OKB spent on createCPU (wei)", okb0 - PUBLISHER.balance);
        assertEq(IProcessor(cpu).name(), "Afterlight");
        console2.log("processor number", FACTORY.cpuCount() - 1);

        ITransistors t = ITransistors(IProcessor(cpu).transistors());
        assertEq(t.creator(), PUBLISHER);
        uint256 nand = t.NAND();
        console2.log("supplyCap", t.supplyCap());
        console2.log("transistor mintPrice + protocolFee (BEM units)", t.mintPrice() + t.protocolFee());
        bem.approve(address(t), type(uint256).max);
        uint256 bem1 = bem.balanceOf(PUBLISHER);
        uint256 okb1 = PUBLISHER.balance;
        t.mint(nand, 1);
        assertEq(t.balanceOf(PUBLISHER, nand), 1);
        console2.log("BEM spent on 1 NAND", bem1 - bem.balanceOf(PUBLISHER));
        console2.log("OKB spent on 1 NAND (wei)", okb1 - PUBLISHER.balance);

        uint256 fee = IProcessor(cpu).TAPEOUT_FEE();
        console2.log("tapeout fee (wei)", fee);
        uint256 id = IProcessor(cpu).tapeout{value: fee}(hex"00000002000002", 1, 1);
        assertEq(IProcessor(cpu).ownerOf(id), PUBLISHER);
        assertEq(IProcessor(cpu).eval(id, hex"01"), hex"00");
        assertEq(IProcessor(cpu).eval(id, hex"00"), hex"01");

        uint256 openFee = OPENER.FEE();
        address container = OPENER.open{value: openFee}(cpu, id);
        console2.log("circuit id", id);
        console2.log("container", container);
        console2.log("total OKB spent (wei)", okb0 - PUBLISHER.balance);
        vm.stopPrank();

        // supplyCap 1 counts mints, not holdings: after the tape-out burned our NAND, nobody can mint another,
        // so nobody else can ever tape out a look-alike circuit under this processor.
        assertEq(t.balanceOf(PUBLISHER, nand), 0);
        assertEq(t.minted(), 1);
        address stranger = address(0xBAD);
        deal(address(bem), stranger, 1e8);
        vm.deal(stranger, 1 ether);
        vm.startPrank(stranger);
        bem.approve(address(t), type(uint256).max);
        vm.expectRevert(bytes("supply cap"));
        t.mint(nand, 1);
        vm.expectRevert();
        IProcessor(cpu).tapeout{value: fee}(hex"00000002000002", 1, 1);
        vm.stopPrank();
        vm.prank(PUBLISHER);
        vm.expectRevert(bytes("supply cap"));
        t.mint(nand, 1);
    }
}
