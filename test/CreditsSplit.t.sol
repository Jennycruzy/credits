// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CreditsSplit} from "../src/CreditsSplit.sol";
import {IQorePQC} from "../src/interfaces/IQorePQC.sol";

contract CreditsSplitTest is Test {
    CreditsSplit credits;
    address constant VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant STATUS = 0x0000000000000000000000000000000000000a02;

    address arbiter = makeAddr("arbiter");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address payer = makeAddr("payer");
    address thief = makeAddr("thief");
    address relayer = makeAddr("relayer");
    uint256 constant BOND = 1 ether;
    bytes constant PUB = hex"abcd";

    function setUp() public {
        credits = new CreditsSplit(BOND, arbiter, 72 hours, 24 hours, 72 hours, "qorechain-diana");
        // Default: every account has a valid, possession-proven ML-DSA-87 key,
        // and every PQ signature verifies. Individual tests override these.
        _mockKey(true);
        _mockVerify(true);
        vm.deal(payer, 100 ether);
        vm.deal(thief, 100 ether);
        vm.deal(alice, 100 ether);
    }

    function _mockKey(bool ok) internal {
        vm.mockCall(STATUS, abi.encodeWithSelector(IQorePQC.pqcKeyStatus.selector), abi.encode(ok, uint8(1), PUB, ok));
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

    function _register(uint32[] memory fp) internal returns (uint256 id) {
        (address[] memory p, uint32[] memory s) = _twoWriters();
        id = credits.register(keccak256("audio"), _commit(fp), p, s);
    }

    function _registerAndSign(uint32[] memory fp) internal returns (uint256 id) {
        id = _register(fp);
        credits.sign(id, 0, hex"1111", false);
        credits.sign(id, 1, hex"2222", false);
    }

    function _frozen(uint256 id) internal view returns (bool f) {
        (,,,,, f,,,) = credits.songs(id);
    }

    // ---- registration + signing ----

    function test_register_and_golive() public {
        uint256 id = _registerAndSign(_fp(1));
        (,,,, uint64 liveAt,,,,) = credits.songs(id);
        assertGt(liveAt, 0, "should be live");
    }

    function test_register_assigns_ids_cannot_be_frontrun() public {
        // fix: ids come from the contract, so nobody can squat a chosen id
        assertEq(_register(_fp(1)), 1);
        vm.prank(thief);
        assertEq(_register(_fp(2)), 2);
        assertEq(_register(_fp(3)), 3);
    }

    function test_register_rejects_bad_shares() public {
        address[] memory p = new address[](1);
        uint32[] memory s = new uint32[](1);
        p[0] = alice;
        s[0] = 9999;
        vm.expectRevert("shares != 100%");
        credits.register(keccak256("a"), bytes32("fp"), p, s);
    }

    function test_sign_requires_pq_key() public {
        uint256 id = _register(_fp(1));
        _mockKey(false);
        vm.expectRevert("no PQ key");
        credits.sign(id, 0, hex"1111", false);
    }

    function test_sign_rejects_bad_signature() public {
        uint256 id = _register(_fp(1));
        _mockVerify(false);
        vm.expectRevert("bad PQ sig");
        credits.sign(id, 0, hex"1111", false);
    }

    function test_sign_checks_the_writers_own_key() public {
        // the key looked up is the WRITER's, whoever relays the transaction
        uint256 id = _register(_fp(1));
        vm.expectCall(STATUS, abi.encodeCall(IQorePQC.pqcKeyStatus, (alice)));
        vm.prank(relayer);
        credits.sign(id, 0, hex"1111", false);
    }

    function test_sign_rejects_unknown_writer_index() public {
        uint256 id = _register(_fp(1));
        vm.expectRevert("not this writer");
        credits.sign(id, 2, hex"1111", false);
    }

    function test_sign_twice_reverts() public {
        uint256 id = _register(_fp(1));
        credits.sign(id, 0, hex"1111", false);
        vm.expectRevert("signed");
        credits.sign(id, 0, hex"1111", false);
    }

    function test_sign_via_wallet_verifies_wallet_framing() public {
        // QoreX signs "qorechain-msg-v1|<chainId>|" ++ data. Only that exact
        // framing verifies when viaWallet = true; the raw bytes do not.
        uint256 id = _register(_fp(1));
        _mockVerify(false);
        bytes memory framed = abi.encodePacked("qorechain-msg-v1|", "qorechain-diana", "|", credits.splitSignBytes(id));
        assertEq(credits.walletSignBytes(credits.splitSignBytes(id)), framed);
        vm.mockCall(VERIFY, abi.encodeCall(IQorePQC.pqcVerify, (PUB, hex"1111", framed)), abi.encode(true));
        vm.expectRevert("bad PQ sig");
        credits.sign(id, 0, hex"1111", false);
        credits.sign(id, 0, hex"1111", true);
        (,, bool signed) = credits.writerOf(id, 0);
        assertTrue(signed);
    }

    // ---- licensing ----

    function test_license_in_window_escrows_then_settles() public {
        uint256 id = _registerAndSign(_fp(1));
        vm.prank(payer);
        credits.license{value: 10 ether}(id);
        (,,,,,,,, uint256 escrow) = credits.songs(id);
        assertEq(escrow, 10 ether, "escrowed");
        assertEq(credits.balance(alice), 0);

        vm.warp(block.timestamp + 73 hours);
        credits.settleEscrow(id);
        assertEq(credits.balance(alice), 6 ether);
        assertEq(credits.balance(bob), 4 ether);
    }

    function test_license_after_window_instant_split_and_withdraw() public {
        uint256 id = _registerAndSign(_fp(1));
        vm.warp(block.timestamp + 73 hours);
        vm.prank(payer);
        credits.license{value: 10 ether}(id);
        assertEq(credits.balance(alice), 6 ether);

        uint256 before = alice.balance;
        vm.prank(alice);
        credits.withdraw();
        assertEq(alice.balance, before + 6 ether);
    }

    function test_license_rejects_frozen() public {
        uint256 copy = _setupCopyAndFreeze();
        vm.prank(payer);
        vm.expectRevert("not licensable");
        credits.license{value: 1 ether}(copy);
    }

    // ---- Tier A challenge ----

    function test_challengeDirect_freezes_copy_and_redirects() public {
        uint32[] memory fp = _fp(7);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 copy = _registerAndSign(fp);
        vm.prank(payer);
        credits.license{value: 5 ether}(copy);

        credits.challengeDirect(copy, orig, 0, fp, fp);
        assertTrue(_frozen(copy), "copy frozen");
        assertEq(credits.balance(alice), 3 ether);
        assertEq(credits.balance(bob), 2 ether);
    }

    function test_challengeDirect_rejects_non_match() public {
        uint256 orig = _registerAndSign(_fp(1));
        vm.warp(block.timestamp + 1 hours);
        uint32[] memory other = _fp(999);
        uint256 copy = _registerAndSign(other);
        vm.expectRevert("no match");
        credits.challengeDirect(copy, orig, 0, other, _fp(1));
    }

    function test_tiny_overlap_cannot_fake_a_match() public {
        // fix: an honest, unrelated later song whose LAST frame happens to equal
        // the original's FIRST frame. At offset -63 only that one frame overlaps
        // (BER 0). Without a minimum overlap this froze an innocent song.
        uint32[] memory a = _fp(1);
        uint32[] memory b = _fp(2);
        b[63] = a[0];
        uint256 orig = _registerAndSign(a);
        vm.warp(block.timestamp + 1 hours);
        uint256 honest = _registerAndSign(b);
        assertEq(credits.quoteBer(b, a, -63), 10000, "1-frame overlap is never a match");
        vm.expectRevert("no match");
        credits.challengeDirect(honest, orig, -63, b, a);
        assertFalse(_frozen(honest));
    }

    function test_frozen_song_cannot_be_used_to_challenge() public {
        // fix: a caught copy must not be able to freeze later songs
        uint32[] memory fp = _fp(7);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 copy1 = _registerAndSign(fp);
        credits.challengeDirect(copy1, orig, 0, fp, fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 later = _registerAndSign(fp);
        vm.expectRevert("old frozen");
        credits.challengeDirect(later, copy1, 0, fp, fp);
    }

    function test_challengeDirect_rejects_old_not_earlier() public {
        uint32[] memory fp = _fp(5);
        uint256 first = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 second = _registerAndSign(fp);
        vm.expectRevert("old not earlier");
        credits.challengeDirect(first, second, 0, fp, fp);
    }

    function test_challengeDirect_rejects_wrong_fp_bytes() public {
        uint32[] memory fp = _fp(3);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 copy = _registerAndSign(fp);
        vm.expectRevert("new fp mismatch");
        credits.challengeDirect(copy, orig, 0, _fp(111), fp);
    }

    // ---- Tier B challenge (optimistic, bonded) ----

    function _variantSetup() internal returns (uint256 orig, uint256 copy, uint256 cid) {
        uint32[] memory fp = _fp(7);
        orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        copy = _registerAndSign(_fp(42)); // pitched copy: its own fp differs
        vm.prank(payer);
        credits.license{value: 4 ether}(copy);
        vm.prank(thief);
        cid = credits.challengeVariant{value: BOND}(copy, orig, 0, fp, fp);
    }

    function test_variant_resolves_after_window() public {
        (, uint256 copy, uint256 cid) = _variantSetup();
        vm.warp(block.timestamp + 25 hours);
        credits.resolveVariant(cid);
        assertTrue(_frozen(copy), "copy frozen after window");
        assertEq(credits.balance(alice), 2.4 ether);
        assertEq(credits.balance(bob), 1.6 ether);
        assertEq(credits.balance(thief), BOND, "bond back to the challenger");
    }

    function test_variant_cannot_resolve_inside_window() public {
        (,, uint256 cid) = _variantSetup();
        vm.expectRevert("in window");
        credits.resolveVariant(cid);
    }

    function test_variant_dispute_needs_copy_writer_and_bond() public {
        (,, uint256 cid) = _variantSetup();
        vm.deal(payer, 10 ether);
        vm.prank(payer); // not a writer of the copy
        vm.expectRevert("not a writer");
        credits.disputeVariant{value: BOND}(cid, 0);
        vm.prank(alice);
        vm.expectRevert("bad bond");
        credits.disputeVariant{value: 0.1 ether}(cid, 0);
    }

    function test_variant_false_challenge_loses_both_bonds() public {
        (, uint256 copy, uint256 cid) = _variantSetup();
        vm.prank(alice); // writer of the accused copy
        credits.disputeVariant{value: BOND}(cid, 0);
        vm.warp(block.timestamp + 25 hours);
        vm.expectRevert("disputed");
        credits.resolveVariant(cid);
        vm.prank(arbiter);
        credits.finalizeDisputed(cid, false);
        assertFalse(_frozen(copy), "not frozen when challenger loses");
        assertEq(credits.balance(alice), 2 * BOND, "accused writer takes both bonds");
    }

    function test_variant_wrong_bond_reverts() public {
        uint32[] memory fp = _fp(7);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 copy = _registerAndSign(_fp(42));
        vm.prank(thief);
        vm.expectRevert("bad bond");
        credits.challengeVariant{value: 0.5 ether}(copy, orig, 0, fp, fp);
    }

    // ---- payee change ----

    function test_payee_change_needs_notice() public {
        uint256 id = _registerAndSign(_fp(1));
        address newPayee = makeAddr("newAlice");
        credits.requestPayeeChange(id, 0, newPayee, hex"dead", false);
        vm.expectRevert("not due");
        credits.applyPayeeChange(id, 0);
        vm.warp(block.timestamp + 73 hours);
        credits.applyPayeeChange(id, 0);
        (address p,,) = credits.writerOf(id, 0);
        assertEq(p, newPayee);
    }

    function test_payee_change_rejects_bad_sig() public {
        uint256 id = _registerAndSign(_fp(1));
        _mockVerify(false);
        vm.expectRevert("bad PQ sig");
        credits.requestPayeeChange(id, 0, makeAddr("x"), hex"dead", false);
    }

    function test_payee_signature_cannot_be_replayed() public {
        // the signed bytes carry a per-writer nonce: once used, they change
        uint256 id = _registerAndSign(_fp(1));
        address b2 = makeAddr("b2");
        bytes memory before = credits.payeeSignBytes(id, 0, b2);
        _mockVerify(false);
        vm.mockCall(VERIFY, abi.encodeCall(IQorePQC.pqcVerify, (PUB, hex"5151", before)), abi.encode(true));
        credits.requestPayeeChange(id, 0, b2, hex"5151", false);
        assertEq(credits.payeeNonce(id, 0), 1);
        vm.expectRevert("bad PQ sig");
        credits.requestPayeeChange(id, 0, b2, hex"5151", false);
    }

    // ---- QCAI audit findings: each one covered by a test ----

    function test_audit_withdraw_reentrancy_cannot_double_spend() public {
        ReentrantPayee evil = new ReentrantPayee(credits);
        uint256 id = _registerWith(address(evil), bob);
        vm.warp(block.timestamp + 73 hours);
        vm.prank(payer);
        credits.license{value: 10 ether}(id); // evil earns 6, bob 4
        uint256 held = address(credits).balance;
        evil.attack();
        assertEq(address(evil).balance, 6 ether, "paid exactly once");
        assertEq(evil.reentryFailed(), true, "the re-entrant call was refused");
        assertEq(credits.balance(address(evil)), 0);
        assertEq(address(credits).balance, held - 6 ether, "bob's 4 untouched");
    }

    function test_audit_failed_send_keeps_balance() public {
        RejectingPayee rej = new RejectingPayee(credits);
        uint256 id = _registerWith(address(rej), bob);
        vm.warp(block.timestamp + 73 hours);
        vm.prank(payer);
        credits.license{value: 10 ether}(id);
        vm.expectRevert("send failed");
        rej.pull();
        assertEq(credits.balance(address(rej)), 6 ether, "balance kept after a failed send");
    }

    function test_audit_finalize_only_arbiter() public {
        (,, uint256 cid) = _variantSetup();
        vm.prank(alice);
        credits.disputeVariant{value: BOND}(cid, 0);
        vm.prank(thief);
        vm.expectRevert("not arbiter");
        credits.finalizeDisputed(cid, true);
    }

    function testFuzz_audit_split_conserves_value(uint96 amount, uint16 share) public {
        vm.assume(amount > 0);
        uint32 a = uint32(share % 10001);
        address[] memory p = new address[](2);
        uint32[] memory s = new uint32[](2);
        p[0] = alice; p[1] = bob; s[0] = a; s[1] = 10000 - a;
        uint256 id = credits.register(keccak256("x"), bytes32("fp"), p, s);
        credits.sign(id, 0, hex"11", false);
        credits.sign(id, 1, hex"22", false);
        vm.warp(block.timestamp + 73 hours);
        vm.deal(payer, amount);
        vm.prank(payer);
        credits.license{value: amount}(id);
        assertEq(credits.balance(alice) + credits.balance(bob), amount, "every wei is split, none lost or created");
        assertEq(credits.balance(bob), uint256(amount) * (10000 - a) / 10000);
    }

    function test_audit_frontrun_challenge_pays_only_real_writers() public {
        uint32[] memory fp = _fp(7);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 copy = _registerAndSign(fp);
        vm.prank(payer);
        credits.license{value: 5 ether}(copy);
        // a front-runner submits the same challenge first: same outcome, no reward
        vm.prank(thief);
        credits.challengeDirect(copy, orig, 0, fp, fp);
        assertEq(credits.balance(thief), 0, "challenger earns nothing");
        assertEq(credits.balance(alice) + credits.balance(bob), 5 ether, "the copy's money goes to the real writers");
        vm.expectRevert("frozen");
        credits.challengeDirect(copy, orig, 0, fp, fp);
    }

    function test_audit_writer_count_capped() public {
        address[] memory p = new address[](17);
        uint32[] memory s = new uint32[](17);
        for (uint256 i; i < 17; i++) { p[i] = address(uint160(i + 1)); s[i] = 1; }
        s[0] = 10000 - 16;
        vm.expectRevert("bad writers");
        credits.register(keccak256("a"), bytes32("fp"), p, s);
    }

    function _registerWith(address w0, address w1) internal returns (uint256 id) {
        address[] memory p = new address[](2);
        uint32[] memory s = new uint32[](2);
        p[0] = w0; p[1] = w1; s[0] = 6000; s[1] = 4000;
        id = credits.register(keccak256("audio"), _commit(_fp(1)), p, s);
        credits.sign(id, 0, hex"11", false);
        credits.sign(id, 1, hex"22", false);
    }

    // ---- sample royalties ----

    address carol = makeAddr("carol");

    function _registerSampleOf(uint256 parent, uint16 share) internal returns (uint256 id) {
        address[] memory p = new address[](1);
        uint32[] memory s = new uint32[](1);
        p[0] = carol; s[0] = 10000;
        id = credits.registerSample(keccak256("lights-out"), _commit(_fp(77)), p, s, parent, share);
        credits.sign(id, 0, hex"33", false);
    }

    function _live(uint256 id) internal view returns (bool) {
        (,,,, uint64 liveAt,,,,) = credits.songs(id);
        return liveAt != 0;
    }

    function test_sample_live_only_after_original_writers_clear() public {
        uint256 orig = _registerAndSign(_fp(1));
        uint256 child = _registerSampleOf(orig, 1500);
        assertFalse(_live(child), "own writers signed, original not cleared yet");
        credits.clearSample(child, 0, hex"aa", false);
        assertFalse(_live(child), "one of two original writers cleared");
        credits.clearSample(child, 1, hex"bb", false);
        assertTrue(_live(child), "all original writers cleared");
    }

    function test_sample_clearance_checks_the_original_writers_key() public {
        uint256 orig = _registerAndSign(_fp(1));
        uint256 child = _registerSampleOf(orig, 1500);
        vm.expectCall(STATUS, abi.encodeCall(IQorePQC.pqcKeyStatus, (bob)));
        credits.clearSample(child, 1, hex"bb", false);
        _mockVerify(false);
        vm.expectRevert("bad PQ sig");
        credits.clearSample(child, 0, hex"aa", false);
    }

    function test_sample_routes_share_to_original_writers() public {
        uint256 orig = _registerAndSign(_fp(1));
        uint256 child = _registerSampleOf(orig, 1500);
        credits.clearSample(child, 0, hex"aa", false);
        credits.clearSample(child, 1, hex"bb", false);
        vm.warp(block.timestamp + 73 hours);
        vm.prank(payer);
        credits.license{value: 10 ether}(child);
        assertEq(credits.balance(alice), 0.9 ether, "60% of the 15% sample share");
        assertEq(credits.balance(bob), 0.6 ether, "40% of the 15% sample share");
        assertEq(credits.balance(carol), 8.5 ether, "the sampling writer keeps the rest");
        (uint256 toOrig, uint256 origId, uint256 toWriters) = credits.previewSplit(child, 10 ether);
        assertEq(toOrig, 1.5 ether); assertEq(origId, orig); assertEq(toWriters, 8.5 ether);
    }

    function test_sample_escrow_release_also_routes() public {
        uint256 orig = _registerAndSign(_fp(1));
        uint256 child = _registerSampleOf(orig, 2000);
        credits.clearSample(child, 0, hex"aa", false);
        credits.clearSample(child, 1, hex"bb", false);
        vm.prank(payer);
        credits.license{value: 5 ether}(child); // inside the window: escrow
        vm.warp(block.timestamp + 73 hours);
        credits.settleEscrow(child);
        assertEq(credits.balance(alice) + credits.balance(bob), 1 ether, "20% to the original");
        assertEq(credits.balance(carol), 4 ether);
    }

    function test_sample_share_bounds_and_parent_must_be_live() public {
        uint256 orig = _registerAndSign(_fp(1));
        address[] memory p = new address[](1);
        uint32[] memory s = new uint32[](1);
        p[0] = carol; s[0] = 10000;
        vm.expectRevert("bad sample share");
        credits.registerSample(keccak256("a"), bytes32("fp"), p, s, orig, 0);
        vm.expectRevert("bad sample share");
        credits.registerSample(keccak256("a"), bytes32("fp"), p, s, orig, 5001);
        uint256 unsigned = _register(_fp(9));
        vm.expectRevert("parent not live");
        credits.registerSample(keccak256("a"), bytes32("fp"), p, s, unsigned, 1000);
    }

    function test_sample_clearance_rules() public {
        uint256 orig = _registerAndSign(_fp(1));
        uint256 child = _registerSampleOf(orig, 1500);
        vm.expectRevert("not a writer of the original");
        credits.clearSample(child, 2, hex"aa", false);
        credits.clearSample(child, 0, hex"aa", false);
        vm.expectRevert("cleared");
        credits.clearSample(child, 0, hex"aa", false);
        vm.expectRevert("not a sample");
        credits.clearSample(orig, 0, hex"aa", false);
    }

    function test_sample_sign_bytes_bind_the_sample_terms() public {
        uint256 orig = _registerAndSign(_fp(1));
        uint256 child = _registerSampleOf(orig, 1500);
        // the co-writers sign the sample terms too: parent id + share close the signed bytes
        bytes memory b = credits.splitSignBytes(child);
        bytes memory tail = new bytes(34);
        for (uint256 i; i < 34; i++) tail[i] = b[b.length - 34 + i];
        assertEq(tail, abi.encodePacked(orig, uint16(1500)));
    }

    function test_cleared_sample_cannot_be_frozen_as_a_copy_of_its_original() public {
        // a cleared sample may contain the original's audio; that is the deal, not theft
        uint32[] memory fp = _fp(7);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        address[] memory p = new address[](1);
        uint32[] memory s = new uint32[](1);
        p[0] = carol; s[0] = 10000;
        uint256 child = credits.registerSample(keccak256("s"), _commit(fp), p, s, orig, 1500);
        credits.sign(child, 0, hex"33", false);
        credits.clearSample(child, 0, hex"aa", false);
        credits.clearSample(child, 1, hex"bb", false);
        vm.expectRevert("cleared sample of this song");
        credits.challengeDirect(child, orig, 0, fp, fp);
        vm.prank(thief);
        vm.expectRevert("cleared sample of this song");
        credits.challengeVariant{value: BOND}(child, orig, 0, fp, fp);
    }

    function test_sample_share_follows_a_frozen_copy_to_the_real_original() public {
        uint32[] memory fp = _fp(7);
        uint256 real = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        uint256 copy = _registerAndSign(fp); // a stolen copy, live for now
        uint256 child = _registerSampleOf(copy, 1000); // someone licenses a sample from the copy
        credits.clearSample(child, 0, hex"aa", false);
        credits.clearSample(child, 1, hex"bb", false);
        credits.challengeDirect(copy, real, 0, fp, fp); // the copy is caught
        assertEq(credits.frozenInto(copy), real);
        (, uint256 to,) = credits.previewSplit(child, 1 ether);
        assertEq(to, real, "the sample share now goes to the real original");
    }

    // ---- sealed terms ----

    function test_sealed_terms_checks_shape() public {
        uint256 id = _registerAndSign(_fp(1));
        bytes memory ct = new bytes(1568);
        bytes memory box = new bytes(60);
        credits.postSealedTerms(id, 1, ct, box);
        vm.expectRevert("bad kem ciphertext");
        credits.postSealedTerms(id, 1, new bytes(100), box);
        vm.expectRevert("not this writer");
        credits.postSealedTerms(id, 2, ct, box);
    }

    // ---- fingerprint maths ----

    function test_ber_exact_values() public view {
        uint32[] memory ff = new uint32[](64);
        uint32[] memory zero = new uint32[](64);
        uint32[] memory a = new uint32[](64);
        uint32[] memory b = new uint32[](64);
        for (uint256 i; i < 64; i++) {
            ff[i] = 0xffffffff;
            a[i] = 1000;
            b[i] = 1001;
        }
        assertEq(credits.quoteBer(ff, zero, 0), 10000, "all bits differ");
        assertEq(credits.quoteBer(a, b, 0), 312, "one bit per word");
        assertEq(credits.quoteBer(a, a, 0), 0, "identical");
        assertEq(credits.quoteBer(a, a, 1), 10000, "63-frame overlap is below the minimum");
    }

    function _setupCopyAndFreeze() internal returns (uint256 copy) {
        uint32[] memory fp = _fp(7);
        uint256 orig = _registerAndSign(fp);
        vm.warp(block.timestamp + 1 hours);
        copy = _registerAndSign(fp);
        credits.challengeDirect(copy, orig, 0, fp, fp);
    }

    // ---- QCAI audit with the QoreChain setting ----

    function test_audit_qc_rejects_any_other_key_algorithm() public {
        // only ML-DSA-87 (id 1) is accepted, even if a key is registered and proven
        uint256 id = _register(_fp(1));
        vm.mockCall(STATUS, abi.encodeWithSelector(IQorePQC.pqcKeyStatus.selector), abi.encode(true, uint8(2), PUB, true));
        vm.expectRevert("no PQ key");
        credits.sign(id, 0, hex"1111", false);
    }

    function test_audit_qc_payee_change_and_clearance_emit_events() public {
        uint256 id = _registerAndSign(_fp(1));
        address newPayee = makeAddr("newAlice");
        credits.requestPayeeChange(id, 0, newPayee, hex"dead", false);
        vm.warp(block.timestamp + 73 hours);
        vm.expectEmit(true, true, false, true, address(credits));
        emit CreditsSplit.PayeeChanged(id, 0, newPayee);
        credits.applyPayeeChange(id, 0);

        uint256 child = _registerSampleOf(id, 1500);
        (address w,,) = credits.writerOf(id, 1);
        vm.expectEmit(true, true, false, true, address(credits));
        emit CreditsSplit.SampleCleared(child, 1, w);
        credits.clearSample(child, 1, hex"bb", false);
    }

    function test_audit_qc_fingerprint_bounds() public {
        // over-long fingerprints are refused; any offset with too little overlap is never a match
        uint32[] memory big = new uint32[](2049);
        vm.expectRevert("fp: too long");
        credits.quoteBer(big, _fp(1), 0);
        assertEq(credits.quoteBer(_fp(1), _fp(1), 64), 10000, "no overlap");
        assertEq(credits.quoteBer(_fp(1), _fp(1), -64), 10000, "no overlap");
        assertEq(credits.quoteBer(_fp(1), _fp(1), type(int256).max / 2), 10000, "huge offset");
        assertEq(credits.quoteBer(_fp(1), _fp(1), 0), 0, "identical");
    }
}

contract ReentrantPayee {
    CreditsSplit immutable c;
    bool public reentryFailed;
    constructor(CreditsSplit _c) { c = _c; }
    function attack() external { c.withdraw(); }
    receive() external payable {
        try c.withdraw() { } catch { reentryFailed = true; }
    }
}

contract RejectingPayee {
    CreditsSplit immutable c;
    constructor(CreditsSplit _c) { c = _c; }
    function pull() external { c.withdraw(); }
    receive() external payable { revert("no"); }

}
