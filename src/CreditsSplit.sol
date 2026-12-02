// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IQorePQC} from "./interfaces/IQorePQC.sol";
import {Fingerprint} from "./lib/Fingerprint.sol";

/// @title CREDITS — post-quantum song ownership, licensing and copy-catching.
/// @notice Co-writers post-quantum-sign who owns a song. Anyone who licenses it
///         pays the vault and the money splits on the spot. A copy registered
///         later is caught by the song's own acoustic fingerprint and its income
///         is redirected to the real writers.
contract CreditsSplit {
    using Fingerprint for uint32[];

    // ---- QoreChain post-quantum precompiles ----
    IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
    IQorePQC internal constant PQC_STATUS = IQorePQC(0x0000000000000000000000000000000000000a02);
    uint8 internal constant ALG_ML_DSA_87 = 1;

    // ---- parameters ----
    uint256 public constant BER_THRESHOLD_BPS = 3000; // 0.30 match threshold
    uint256 public immutable CHALLENGE_WINDOW; // escrow period after a song goes live (production: 72 h)
    uint256 public immutable COUNTER_WINDOW; // Tier-B dispute period (production: 24 h)
    uint256 public immutable PAYEE_NOTICE; // payout-address change notice (production: 72 h)
    uint256 public immutable challengeBond;
    address public immutable arbiter; // resolves Tier-B disputes (documented, optimistic tier only)
    /// @notice Native chain id. A QoreX wallet signs messages as
    ///         "qorechain-msg-v1|" ++ chainId ++ "|" ++ data, so a writer can sign
    ///         a split sheet straight from the wallet.
    string public nativeChainId;

    string internal constant SIGN_DOMAIN = "credits-split-v1";
    string internal constant PAYEE_DOMAIN = "credits-payee-v1";
    string internal constant WALLET_DOMAIN = "qorechain-msg-v1|";
    string internal constant CLEAR_DOMAIN = "credits-clear-v1";
    uint256 public constant MAX_SAMPLE_SHARE_BPS = 5000;

    struct Writer {
        address payee;
        uint32 shareBps;
        bool hasSigned;
    }

    struct Song {
        bytes32 audioHash;
        bytes32 fpCommit;
        bytes32 writersDigest;
        uint64 registeredAt;
        uint64 liveAt; // 0 until all writers have signed
        bool frozen;
        uint16 signedCount;
        uint16 writerCount;
        uint256 escrow; // licence income held during the challenge window
    }

    struct PendingPayee {
        address newPayee;
        uint64 applyAt;
    }

    struct VariantChallenge {
        address challenger;
        uint256 newId;
        uint256 oldId;
        uint256 bond;
        uint64 resolveAt;
        bool disputed;
        bool resolved;
        address disputer;
    }

    mapping(uint256 => Song) public songs;
    mapping(uint256 => mapping(uint256 => Writer)) public writerOf;
    mapping(uint256 => mapping(uint256 => PendingPayee)) public pendingPayee;
    mapping(address => uint256) public balance;
    mapping(uint256 => VariantChallenge) public variantChallenges;
    uint256 public variantCount;
    uint256 public songCount;
    uint256 private _locked = 1;
    /// @notice Per-writer counter bound into every payee-change signature, so a
    ///         used signature can never be replayed.
    mapping(uint256 => mapping(uint256 => uint256)) public payeeNonce;

    /// @notice A song that samples an earlier one routes `shareBps` of every
    ///         payment to the original's writers, once they have all cleared it.
    struct Sample {
        uint256 parentId;
        uint16 shareBps;
        uint16 clearedCount;
    }
    mapping(uint256 => Sample) public sampleOf;
    mapping(uint256 => mapping(uint256 => bool)) public sampleCleared; // child => parent writer index => cleared
    /// @notice A frozen copy points at the song it copied, so money routed to
    ///         the copy (e.g. a sample share) follows on to the real writers.
    mapping(uint256 => uint256) public frozenInto;

    event Registered(uint256 indexed songId, bytes32 audioHash, bytes32 fpCommit, uint16 writers);
    event Signed(uint256 indexed songId, uint256 indexed writerIndex, address writer);
    event Live(uint256 indexed songId, uint64 at);
    event Licensed(uint256 indexed songId, address indexed payer, uint256 amount, bool escrowed);
    event Withdrawn(address indexed who, uint256 amount);
    event FrozenDirect(uint256 indexed newId, uint256 indexed oldId, uint256 berBps);
    event VariantOpened(uint256 indexed challengeId, uint256 indexed newId, uint256 indexed oldId);
    event VariantResolved(uint256 indexed challengeId, bool frozen);
    event VariantDisputed(uint256 indexed challengeId, address disputer);
    event PayeeChangeRequested(uint256 indexed songId, uint256 indexed writerIndex, address newPayee, uint64 applyAt);
    event PayeeChanged(uint256 indexed songId, uint256 indexed writerIndex, address newPayee);
    event SampleRegistered(uint256 indexed songId, uint256 indexed parentId, uint16 shareBps);
    event SampleCleared(uint256 indexed songId, uint256 indexed parentWriterIndex, address writer);
    event SealedTerms(
        uint256 indexed songId, uint256 indexed writerIndex, address indexed sender, bytes kemCiphertext, bytes box
    );

    /// @dev Reentrancy guard for the one function that sends value out.
    modifier nonReentrant() {
        require(_locked == 1, "reentrant");
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(
        uint256 _challengeBond,
        address _arbiter,
        uint256 _challengeWindow,
        uint256 _counterWindow,
        uint256 _payeeNotice,
        string memory _nativeChainId
    ) {
        require(_arbiter != address(0) && _challengeBond > 0, "bad config");
        challengeBond = _challengeBond;
        arbiter = _arbiter;
        CHALLENGE_WINDOW = _challengeWindow;
        COUNTER_WINDOW = _counterWindow;
        PAYEE_NOTICE = _payeeNotice;
        nativeChainId = _nativeChainId;
    }

    // ------------------------------------------------------------------
    // Registration + signing
    // ------------------------------------------------------------------

    /// @notice Register a song and its writers. Live only once every writer signs.
    /// @dev Ids are assigned by the contract, so a registration cannot be
    ///      front-run onto a chosen id.
    function register(
        bytes32 audioHash,
        bytes32 fpCommit,
        address[] calldata payees,
        uint32[] calldata sharesBps
    ) external returns (uint256 songId) {
        songId = _register(audioHash, fpCommit, payees, sharesBps);
    }

    /// @notice Register a song that samples `parentId`, giving the original's
    ///         writers `shareBps` of every payment. It goes live only when its
    ///         own writers have signed AND every writer of the original has
    ///         cleared the sample with their ML-DSA-87 key.
    function registerSample(
        bytes32 audioHash,
        bytes32 fpCommit,
        address[] calldata payees,
        uint32[] calldata sharesBps,
        uint256 parentId,
        uint16 shareBps
    ) external returns (uint256 songId) {
        Song storage p = songs[parentId];
        require(p.liveAt != 0 && !p.frozen, "parent not live");
        require(shareBps > 0 && shareBps <= MAX_SAMPLE_SHARE_BPS, "bad sample share");
        songId = _register(audioHash, fpCommit, payees, sharesBps);
        sampleOf[songId] = Sample({parentId: parentId, shareBps: shareBps, clearedCount: 0});
        emit SampleRegistered(songId, parentId, shareBps);
    }

    function _register(
        bytes32 audioHash,
        bytes32 fpCommit,
        address[] calldata payees,
        uint32[] calldata sharesBps
    ) internal returns (uint256 songId) {
        songId = ++songCount;
        uint256 n = payees.length;
        require(n > 0 && n == sharesBps.length && n <= 16, "bad writers");
        uint256 total;
        for (uint256 i = 0; i < n; i++) {
            require(payees[i] != address(0), "zero payee");
            total += sharesBps[i];
            writerOf[songId][i] = Writer({payee: payees[i], shareBps: sharesBps[i], hasSigned: false});
        }
        require(total == 10000, "shares != 100%");

        bytes32 wd = keccak256(abi.encode(payees, sharesBps));
        songs[songId] = Song({
            audioHash: audioHash,
            fpCommit: fpCommit,
            writersDigest: wd,
            registeredAt: uint64(block.timestamp),
            liveAt: 0,
            frozen: false,
            signedCount: 0,
            writerCount: uint16(n),
            escrow: 0
        });
        emit Registered(songId, audioHash, fpCommit, uint16(n));
    }

    /// @notice The exact bytes a writer signs with ML-DSA-87 for a split sheet.
    function splitSignBytes(uint256 songId) public view returns (bytes memory) {
        Song storage s = songs[songId];
        return abi.encodePacked(
            SIGN_DOMAIN, block.chainid, address(this), songId, s.audioHash, s.fpCommit, s.writersDigest,
            sampleOf[songId].parentId, sampleOf[songId].shareBps
        );
    }

    /// @notice The bytes a QoreX wallet actually signs for `data`.
    function walletSignBytes(bytes memory data) public view returns (bytes memory) {
        return abi.encodePacked(WALLET_DOMAIN, nativeChainId, "|", data);
    }

    /// @dev `who` must hold a registered, possession-proven ML-DSA-87 key on
    ///      QoreChain, and `signature` must verify over `data` (raw) or over the
    ///      wallet framing of `data`.
    function _requirePqAuth(address who, bytes memory data, bytes calldata signature, bool viaWallet) internal view {
        (bool reg, uint8 alg, bytes memory pub, bool poss) = PQC_STATUS.pqcKeyStatus(who);
        require(reg && poss && alg == ALG_ML_DSA_87, "no PQ key");
        require(PQC_VERIFY.pqcVerify(pub, signature, viaWallet ? walletSignBytes(data) : data), "bad PQ sig");
    }

    /// @notice Add a writer's post-quantum signature. Anyone may submit it (a
    ///         relayer pays the gas); only the writer's registered ML-DSA-87
    ///         key can produce a signature that verifies.
    function sign(uint256 songId, uint256 writerIndex, bytes calldata signature, bool viaWallet) external {
        Song storage s = songs[songId];
        require(s.registeredAt != 0, "no song");
        require(writerIndex < s.writerCount, "not this writer");
        Writer storage w = writerOf[songId][writerIndex];
        require(!w.hasSigned, "signed");
        _requirePqAuth(w.payee, splitSignBytes(songId), signature, viaWallet);

        w.hasSigned = true;
        s.signedCount += 1;
        emit Signed(songId, writerIndex, w.payee);
        _maybeLive(songId);
    }

    /// @dev Live once every writer has signed and, for a sample, every writer
    ///      of the original has cleared it.
    function _maybeLive(uint256 songId) internal {
        Song storage s = songs[songId];
        if (s.liveAt != 0 || s.signedCount != s.writerCount) return;
        Sample storage sm = sampleOf[songId];
        if (sm.parentId != 0 && sm.clearedCount != songs[sm.parentId].writerCount) return;
        s.liveAt = uint64(block.timestamp);
        emit Live(songId, s.liveAt);
    }

    /// @notice The bytes a writer of the ORIGINAL signs to clear a sample.
    function clearSignBytes(uint256 songId) public view returns (bytes memory) {
        Song storage s = songs[songId];
        Sample storage sm = sampleOf[songId];
        return abi.encodePacked(
            CLEAR_DOMAIN, block.chainid, address(this), songId, sm.parentId, sm.shareBps, s.fpCommit, s.writersDigest
        );
    }

    /// @notice A writer of the original clears a sample (ML-DSA-87; anyone may relay).
    function clearSample(uint256 songId, uint256 parentWriterIndex, bytes calldata signature, bool viaWallet) external {
        Sample storage sm = sampleOf[songId];
        require(sm.parentId != 0, "not a sample");
        require(parentWriterIndex < songs[sm.parentId].writerCount, "not a writer of the original");
        require(!sampleCleared[songId][parentWriterIndex], "cleared");
        address w = writerOf[sm.parentId][parentWriterIndex].payee;
        _requirePqAuth(w, clearSignBytes(songId), signature, viaWallet);
        sampleCleared[songId][parentWriterIndex] = true;
        sm.clearedCount += 1;
        emit SampleCleared(songId, parentWriterIndex, w);
        _maybeLive(songId);
    }

    // ------------------------------------------------------------------
    // Licensing + payouts
    // ------------------------------------------------------------------

    /// @notice License a song. Established songs pay out instantly; a song still
    ///         inside its challenge window holds the income in escrow.
    function license(uint256 songId) external payable {
        Song storage s = songs[songId];
        require(s.liveAt != 0 && !s.frozen, "not licensable");
        require(msg.value > 0, "no value");
        if (block.timestamp <= s.liveAt + CHALLENGE_WINDOW) {
            s.escrow += msg.value;
            emit Licensed(songId, msg.sender, msg.value, true);
        } else {
            _split(songId, msg.value);
            emit Licensed(songId, msg.sender, msg.value, false);
        }
    }

    /// @dev Pays a song's money out. A sample first routes its share to the
    ///      original (or, if the original was a frozen copy, to the song it
    ///      copied); the rest splits among the song's own writers.
    function _split(uint256 songId, uint256 amount) internal {
        Sample storage sm = sampleOf[songId];
        if (sm.parentId != 0) {
            uint256 cut = (amount * sm.shareBps) / 10000;
            uint256 to = sm.parentId;
            for (uint256 k = 0; k < 4 && songs[to].frozen && frozenInto[to] != 0; k++) to = frozenInto[to];
            _payWriters(to, cut);
            amount -= cut;
        }
        _payWriters(songId, amount);
    }

    function _payWriters(uint256 songId, uint256 amount) internal {
        uint256 n = songs[songId].writerCount;
        uint256 paid;
        for (uint256 i = 0; i < n; i++) {
            Writer storage w = writerOf[songId][i];
            uint256 part = (amount * w.shareBps) / 10000;
            balance[w.payee] += part;
            paid += part;
        }
        if (paid < amount) {
            // rounding dust to the first writer
            balance[writerOf[songId][0].payee] += amount - paid;
        }
    }

    /// @notice Release escrow to a song's own writers once its window closes
    ///         unchallenged. Anyone may call.
    function settleEscrow(uint256 songId) external {
        Song storage s = songs[songId];
        require(s.liveAt != 0 && !s.frozen, "not settleable");
        require(block.timestamp > s.liveAt + CHALLENGE_WINDOW, "in window");
        uint256 esc = s.escrow;
        require(esc > 0, "nothing");
        s.escrow = 0;
        _split(songId, esc);
    }

    /// @notice Withdraw your balance. Checks-effects-interactions plus a
    ///         reentrancy guard; a failed send reverts and keeps the balance.
    function withdraw() external nonReentrant {
        uint256 amt = balance[msg.sender];
        require(amt > 0, "nothing");
        balance[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amt}("");
        require(ok, "send failed");
        emit Withdrawn(msg.sender, amt);
    }

    // ------------------------------------------------------------------
    // Challenge — Tier A (trustless, instant)
    // ------------------------------------------------------------------

    /// @notice A copy whose own fingerprint matches an earlier song: caught
    ///         on-chain now. Full fingerprints are supplied and checked against
    ///         each song's stored commitment.
    function challengeDirect(
        uint256 newId,
        uint256 oldId,
        int256 offset,
        uint32[] calldata fpNew,
        uint32[] calldata fpOld
    ) external {
        Song storage sNew = songs[newId];
        Song storage sOld = songs[oldId];
        require(sNew.registeredAt != 0 && sOld.liveAt != 0, "no songs");
        require(!sNew.frozen, "frozen");
        require(!sOld.frozen, "old frozen");
        require(sOld.liveAt < sNew.registeredAt, "old not earlier");
        require(sampleOf[newId].parentId != oldId || songs[newId].liveAt == 0, "cleared sample of this song");
        require(fpNew.commit() == sNew.fpCommit, "new fp mismatch");
        require(fpOld.commit() == sOld.fpCommit, "old fp mismatch");

        uint256 ber = fpNew.berBps(fpOld, offset);
        require(ber < BER_THRESHOLD_BPS, "no match");
        _freeze(newId, oldId);
        emit FrozenDirect(newId, oldId, ber);
    }

    function _freeze(uint256 newId, uint256 oldId) internal {
        Song storage sNew = songs[newId];
        sNew.frozen = true;
        frozenInto[newId] = oldId;
        uint256 esc = sNew.escrow;
        if (esc > 0) {
            sNew.escrow = 0;
            _split(oldId, esc); // the copy's income goes to the real writers
        }
    }

    // ------------------------------------------------------------------
    // Challenge — Tier B (pitch/speed: optimistic, bonded)
    // ------------------------------------------------------------------

    /// @notice A pitch/speed copy: the challenger supplies a pitch-normalised
    ///         fingerprint of the copy's audio that matches the original, plus a
    ///         bond. If undisputed for COUNTER_WINDOW, the copy is frozen.
    function challengeVariant(
        uint256 newId,
        uint256 oldId,
        int256 offset,
        uint32[] calldata variantFp,
        uint32[] calldata fpOld
    ) external payable returns (uint256 challengeId) {
        require(msg.value == challengeBond, "bad bond");
        Song storage sNew = songs[newId];
        Song storage sOld = songs[oldId];
        require(sNew.registeredAt != 0 && sOld.liveAt != 0, "no songs");
        require(!sNew.frozen, "frozen");
        require(!sOld.frozen, "old frozen");
        require(sOld.liveAt < sNew.registeredAt, "old not earlier");
        require(sampleOf[newId].parentId != oldId || songs[newId].liveAt == 0, "cleared sample of this song");
        require(fpOld.commit() == sOld.fpCommit, "old fp mismatch");
        require(variantFp.berBps(fpOld, offset) < BER_THRESHOLD_BPS, "variant no match");

        challengeId = ++variantCount;
        variantChallenges[challengeId] = VariantChallenge({
            challenger: msg.sender,
            newId: newId,
            oldId: oldId,
            bond: msg.value,
            resolveAt: uint64(block.timestamp + COUNTER_WINDOW),
            disputed: false,
            resolved: false,
            disputer: address(0)
        });
        emit VariantOpened(challengeId, newId, oldId);
    }

    /// @notice A writer of the challenged copy disputes, posting a matching
    ///         bond. The challenge then cannot auto-resolve and goes to the
    ///         arbiter; the loser's bond goes to the winner.
    function disputeVariant(uint256 challengeId, uint256 writerIndex) external payable {
        VariantChallenge storage c = variantChallenges[challengeId];
        require(!c.resolved && c.resolveAt != 0, "no challenge");
        require(!c.disputed, "already disputed");
        require(block.timestamp <= c.resolveAt, "window closed");
        require(msg.value == challengeBond, "bad bond");
        require(writerIndex < songs[c.newId].writerCount && writerOf[c.newId][writerIndex].payee == msg.sender, "not a writer");
        c.disputed = true;
        c.disputer = msg.sender;
        emit VariantDisputed(challengeId, msg.sender);
    }

    /// @notice After the window, an undisputed variant challenge freezes the copy
    ///         and returns the bond to the challenger.
    function resolveVariant(uint256 challengeId) external {
        VariantChallenge storage c = variantChallenges[challengeId];
        require(!c.resolved && c.resolveAt != 0, "no challenge");
        require(block.timestamp > c.resolveAt, "in window");
        require(!c.disputed, "disputed");
        c.resolved = true;
        _freeze(c.newId, c.oldId);
        balance[c.challenger] += c.bond;
        emit VariantResolved(challengeId, true);
    }

    /// @notice Arbiter resolves a disputed variant challenge (optimistic tier
    ///         only). challengerWins → freeze + bond back; else bond is slashed
    ///         to the copy's first writer.
    function finalizeDisputed(uint256 challengeId, bool challengerWins) external {
        require(msg.sender == arbiter, "not arbiter");
        VariantChallenge storage c = variantChallenges[challengeId];
        require(!c.resolved && c.disputed, "not disputed");
        c.resolved = true;
        uint256 pot = c.bond + challengeBond; // both bonds
        if (challengerWins) {
            _freeze(c.newId, c.oldId);
            balance[c.challenger] += pot;
            emit VariantResolved(challengeId, true);
        } else {
            balance[c.disputer] += pot; // false challenge: the accused writer takes both bonds
            emit VariantResolved(challengeId, false);
        }
    }

    // ------------------------------------------------------------------
    // Payee change — ML-DSA authorized, 72-hour notice
    // ------------------------------------------------------------------

    function payeeSignBytes(uint256 songId, uint256 writerIndex, address newPayee)
        public
        view
        returns (bytes memory)
    {
        return abi.encodePacked(
            PAYEE_DOMAIN, block.chainid, address(this), songId, writerIndex, newPayee, payeeNonce[songId][writerIndex]
        );
    }

    /// @notice Request a payout-address change. Requires the current payee's
    ///         ML-DSA-87 signature — a leaked classical key alone cannot do this.
    function requestPayeeChange(
        uint256 songId,
        uint256 writerIndex,
        address newPayee,
        bytes calldata signature,
        bool viaWallet
    ) external {
        require(writerIndex < songs[songId].writerCount, "not this writer");
        Writer storage w = writerOf[songId][writerIndex];
        require(newPayee != address(0), "zero payee");
        _requirePqAuth(w.payee, payeeSignBytes(songId, writerIndex, newPayee), signature, viaWallet);
        payeeNonce[songId][writerIndex] += 1;
        uint64 applyAt = uint64(block.timestamp + PAYEE_NOTICE);
        pendingPayee[songId][writerIndex] = PendingPayee({newPayee: newPayee, applyAt: applyAt});
        emit PayeeChangeRequested(songId, writerIndex, newPayee, applyAt);
    }

    function applyPayeeChange(uint256 songId, uint256 writerIndex) external {
        PendingPayee storage p = pendingPayee[songId][writerIndex];
        require(p.applyAt != 0 && block.timestamp >= p.applyAt, "not due");
        writerOf[songId][writerIndex].payee = p.newPayee;
        emit PayeeChanged(songId, writerIndex, p.newPayee);
        delete pendingPayee[songId][writerIndex];
    }
    // ------------------------------------------------------------------
    // Sealed deal terms — ML-KEM-1024
    // ------------------------------------------------------------------

    /// @notice Post deal terms sealed to one writer's ML-KEM-1024 key (registered
    ///         on QoreChain via MsgRegisterKEMKey). Sealing and opening happen in
    ///         the client; the chain only carries ciphertext. Nothing is stored.
    /// @param kemCiphertext ML-KEM-1024 encapsulation (1568 bytes)
    /// @param box AES-256-GCM nonce ++ ciphertext ++ tag of the terms
    function postSealedTerms(uint256 songId, uint256 writerIndex, bytes calldata kemCiphertext, bytes calldata box)
        external
    {
        require(writerIndex < songs[songId].writerCount, "not this writer");
        require(kemCiphertext.length == 1568, "bad kem ciphertext");
        require(box.length > 28 && box.length <= 4096, "bad box");
        emit SealedTerms(songId, writerIndex, msg.sender, kemCiphertext, box);
    }

    /// @notice How a payment of `amount` would be paid out: the original's
    ///         share for a sample, and what stays with the song's own writers.
    function previewSplit(uint256 songId, uint256 amount) external view returns (uint256 toOriginal, uint256 originalId, uint256 toWriters) {
        Sample storage sm = sampleOf[songId];
        if (sm.parentId != 0) {
            toOriginal = (amount * sm.shareBps) / 10000;
            originalId = sm.parentId;
            for (uint256 k = 0; k < 4 && songs[originalId].frozen && frozenInto[originalId] != 0; k++) originalId = frozenInto[originalId];
        }
        toWriters = amount - toOriginal;
    }

    /// @notice Public bit-error-rate (basis points) between two fingerprints at
    ///         an alignment. Lets anyone — a UI, or an offline judge script —
    ///         reproduce a match decision the contract would make.
    function quoteBer(uint32[] calldata a, uint32[] calldata b, int256 offset)
        external
        pure
        returns (uint256)
    {
        return a.berBps(b, offset);
    }
}
