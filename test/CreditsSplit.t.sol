// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CreditsSplit} from "../src/CreditsSplit.sol";
import {IQorePQC} from "../src/interfaces/IQorePQC.sol";
import {Fingerprint} from "../src/lib/Fingerprint.sol";

contract CreditsSplitTest is Test {
    CreditsSplit credits;
    address constant VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant STATUS = 0x0000000000000000000000000000000000000a02;

    address arbiter = makeAddr("arbiter");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address payer = makeAddr("payer");
    address thief = makeAddr("thief");
    uint256 constant BOND = 1 ether;

    function setUp() public {
        credits = new CreditsSplit(BOND, arbiter);
        // Default: every account has a valid, possession-proven ML-DSA-87 key,
        // and every PQ signature verifies. Individual tests override these.
        _mockKey(true);
        _mockVerify(true);
        vm.deal(payer, 100 ether);
        vm.deal(thief, 100 ether);
    }

    function _mockKey(bool ok) internal {
        vm.mockCall(
            STATUS,
            abi.encodeWithSelector(IQorePQC.pqcKeyStatus.selector),
            abi.encode(ok, uint8(1), bytes(hex"abcd"), ok)
        );
    }

    function _mockVerify(bool ok) internal {
        vm.mockCall(VERIFY, abi.encodeWithSelector(IQorePQC.pqcVerify.selector), abi.encode(ok));
    }

    function _twoWriters() internal view returns (address[] memory p, uint32[] memory s) {
        p = new address[](2);
        s = new uint32[](2);
        p[0] = alice;
        p[1] = bob;
        s[0] = 6000;
        s[1] = 4000;
    }

    function _fp(uint32 seed) internal pure returns (uint32[] memory f) {
        f = new uint32[](64);
        for (uint32 i = 0; i < 64; i++) {
            f[i] = uint32(uint256(keccak256(abi.encode(seed, i))));
        }
    }

    function _commit(uint32[] memory f) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(f));
    }

    function _registerAndSign(uint256 id, uint32[] memory fp) internal {
        (address[] memory p, uint32[] memory s) = _twoWriters();
        credits.register(id, keccak256("audio"), _commit(fp), p, s);
        vm.prank(alice);
        credits.sign(id, 0, hex"1111");
        vm.prank(bob);
        credits.sign(id, 1, hex"2222");
    }

    // ---- registration + signing ----

    function test_register_and_golive() public {
        _registerAndSign(1, _fp(1));
        (,,,, uint64 liveAt,,,,) = credits.songs(1);
        assertGt(liveAt, 0, "should be live");
    }

    function test_register_rejects_bad_shares() public {
        address[] memory p = new address[](1);
        uint32[] memory s = new uint32[](1);
        p[0] = alice;
        s[0] = 9999;
        vm.expectRevert("shares != 100%");
        credits.register(1, keccak256("a"), bytes32("fp"), p, s);
    }

    function test_sign_requires_pq_key() public {
        (address[] memory p, uint32[] memory s) = _twoWriters();
        credits.register(1, keccak256("a"), bytes32("fp"), p, s);
        _mockKey(false);
        vm.prank(alice);
        vm.expectRevert("no PQ key");
        credits.sign(1, 0, hex"1111");
    }

    function test_sign_rejects_bad_signature() public {
        (address[] memory p, uint32[] memory s) = _twoWriters();
        credits.register(1, keccak256("a"), bytes32("fp"), p, s);
        _mockVerify(false);
        vm.prank(alice);
        vm.expectRevert("bad PQ sig");
        credits.sign(1, 0, hex"1111");
    }

    function test_sign_wrong_writer() public {
        (address[] memory p, uint32[] memory s) = _twoWriters();
        credits.register(1, keccak256("a"), bytes32("fp"), p, s);
        vm.prank(bob);
        vm.expectRevert("not this writer");
        credits.sign(1, 0, hex"1111");
    }

    // ---- licensing ----

    function test_license_in_window_escrows_then_settles() public {
        _registerAndSign(1, _fp(1));
        vm.prank(payer);
        credits.license{value: 10 ether}(1);
        (,,,,,,,, uint256 escrow) = credits.songs(1);
        assertEq(escrow, 10 ether, "escrowed");
        assertEq(credits.balance(alice), 0);

        vm.warp(block.timestamp + 73 hours);
        credits.settleEscrow(1);
        assertEq(credits.balance(alice), 6 ether);
        assertEq(credits.balance(bob), 4 ether);
    }

    function test_license_after_window_instant_split_and_withdraw() public {
        _registerAndSign(1, _fp(1));
        vm.warp(block.timestamp + 73 hours);
        vm.prank(payer);
        credits.license{value: 10 ether}(1);
        assertEq(credits.balance(alice), 6 ether);

        uint256 before = alice.balance;
        vm.prank(alice);
        credits.withdraw();
        assertEq(alice.balance, before + 6 ether);
    }

    function test_license_rejects_frozen() public {
        _setupCopyAndFreeze();
        vm.prank(payer);
        vm.expectRevert("not licensable");
        credits.license{value: 1 ether}(2);
    }

    // ---- Tier A challenge ----

    function test_challengeDirect_freezes_copy_and_redirects() public {
        uint32[] memory fp = _fp(7);
        _registerAndSign(1, fp); // original, live at t0
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(2, fp); // exact copy, registered later
        // copy earns in its window
        vm.prank(payer);
        credits.license{value: 5 ether}(2);

        credits.challengeDirect(2, 1, 0, fp, fp);
        (,,,,, bool frozen,,,) = credits.songs(2);
        assertTrue(frozen, "copy frozen");
        // the copy's escrow went to the ORIGINAL writers
        assertEq(credits.balance(alice), 3 ether);
        assertEq(credits.balance(bob), 2 ether);
    }

    function test_challengeDirect_rejects_non_match() public {
        _registerAndSign(1, _fp(1));
        vm.warp(block.timestamp + 1 hours);
        uint32[] memory other = _fp(999);
        _registerAndSign(2, other);
        vm.expectRevert("no match");
        credits.challengeDirect(2, 1, 0, other, _fp(1));
    }

    function test_challengeDirect_rejects_old_not_earlier() public {
        uint32[] memory fp = _fp(5);
        _registerAndSign(2, fp); // "new" registered first
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(1, fp);
        vm.expectRevert("old not earlier");
        credits.challengeDirect(2, 1, 0, fp, fp);
    }

    function test_challengeDirect_rejects_wrong_fp_bytes() public {
        uint32[] memory fp = _fp(3);
        _registerAndSign(1, fp);
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(2, fp);
        vm.expectRevert("new fp mismatch");
        credits.challengeDirect(2, 1, 0, _fp(111), fp);
    }

    // ---- Tier B challenge (optimistic) ----

    function test_variant_resolves_after_window() public {
        uint32[] memory fp = _fp(7);
        _registerAndSign(1, fp);
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(2, _fp(42)); // pitched copy: its own fp differs
        vm.prank(payer);
        credits.license{value: 4 ether}(2);

        // challenger supplies a normalised variant that matches the original
        vm.prank(thief);
        uint256 cid = credits.challengeVariant{value: BOND}(2, 1, 0, fp, fp);

        vm.warp(block.timestamp + 25 hours);
        credits.resolveVariant(cid);
        (,,,,, bool frozen,,,) = credits.songs(2);
        assertTrue(frozen, "copy frozen after window");
        assertEq(credits.balance(alice), 2.4 ether); // 60% of the 4-eth escrow -> original writers
        assertEq(credits.balance(bob), 1.6 ether);
        assertEq(credits.balance(thief), BOND); // bond returned to the challenger
    }

    function test_variant_dispute_blocks_autoresolve() public {
        uint32[] memory fp = _fp(7);
        _registerAndSign(1, fp);
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(2, _fp(42));
        vm.prank(thief);
        uint256 cid = credits.challengeVariant{value: BOND}(2, 1, 0, fp, fp);
        credits.disputeVariant(cid);
        vm.warp(block.timestamp + 25 hours);
        vm.expectRevert("disputed");
        credits.resolveVariant(cid);

        // arbiter rules against the challenger -> bond slashed, not frozen
        vm.prank(arbiter);
        credits.finalizeDisputed(cid, false);
        (,,,,, bool frozen,,,) = credits.songs(2);
        assertFalse(frozen, "not frozen when challenger loses");
    }

    function test_variant_wrong_bond_reverts() public {
        uint32[] memory fp = _fp(7);
        _registerAndSign(1, fp);
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(2, _fp(42));
        vm.prank(thief);
        vm.expectRevert("bad bond");
        credits.challengeVariant{value: 0.5 ether}(2, 1, 0, fp, fp);
    }

    // ---- payee change ----

    function test_payee_change_needs_notice() public {
        _registerAndSign(1, _fp(1));
        address newPayee = makeAddr("newAlice");
        vm.prank(alice);
        credits.requestPayeeChange(1, 0, newPayee, hex"dead");
        vm.expectRevert("not due");
        credits.applyPayeeChange(1, 0);
        vm.warp(block.timestamp + 73 hours);
        credits.applyPayeeChange(1, 0);
        (address p,,) = credits.writerOf(1, 0);
        assertEq(p, newPayee);
    }

    function test_payee_change_rejects_bad_sig() public {
        _registerAndSign(1, _fp(1));
        _mockVerify(false);
        vm.prank(alice);
        vm.expectRevert("bad PQ sig");
        credits.requestPayeeChange(1, 0, makeAddr("x"), hex"dead");
    }

    function test_ber_exact_values() public view {
        uint32[] memory ff = new uint32[](8);
        uint32[] memory zero = new uint32[](8);
        for (uint256 i; i < 8; i++) ff[i] = 0xffffffff;
        assertEq(credits.quoteBer(ff, zero, 0), 10000, "all bits differ");
        uint32[] memory a = new uint32[](8);
        uint32[] memory b = new uint32[](8);
        for (uint256 i; i < 8; i++) { a[i] = 1000; b[i] = 1001; }
        assertEq(credits.quoteBer(a, b, 0), 312, "one bit per word");
        assertEq(credits.quoteBer(a, a, 0), 0, "identical");
    }

    // helper used by test_license_rejects_frozen
    function _setupCopyAndFreeze() internal {
        uint32[] memory fp = _fp(7);
        _registerAndSign(1, fp);
        vm.warp(block.timestamp + 1 hours);
        _registerAndSign(2, fp);
        credits.challengeDirect(2, 1, 0, fp, fp);
    }
}
