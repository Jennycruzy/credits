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
    uint256 public constant CHALLENGE_WINDOW = 72 hours; // escrow period after a song goes live
    uint256 public constant COUNTER_WINDOW = 24 hours; // Tier-B dispute period
    uint256 public constant BER_THRESHOLD_BPS = 3000; // 0.30 match threshold
    uint256 public constant PAYEE_NOTICE = 72 hours;
    uint256 public immutable challengeBond;
    address public immutable arbiter; // resolves Tier-B disputes (documented, optimistic tier only)

    string internal constant SIGN_DOMAIN = "credits-split-v1";
    string internal constant PAYEE_DOMAIN = "credits-payee-v1";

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
    }

    mapping(uint256 => Song) public songs;
    mapping(uint256 => mapping(uint256 => Writer)) public writerOf;
    mapping(uint256 => mapping(uint256 => PendingPayee)) public pendingPayee;
    mapping(address => uint256) public balance;
    mapping(uint256 => VariantChallenge) public variantChallenges;
    uint256 public variantCount;

    event Registered(uint256 indexed songId, bytes32 audioHash, bytes32 fpCommit, uint16 writers);
    event Signed(uint256 indexed songId, uint256 indexed writerIndex, address writer);
    event Live(uint256 indexed songId, uint64 at);
    event Licensed(uint256 indexed songId, address indexed payer, uint256 amount, bool escrowed);
    event Withdrawn(address indexed who, uint256 amount);
    event FrozenDirect(uint256 indexed newId, uint256 indexed oldId, uint256 berBps);
    event VariantOpened(uint256 indexed challengeId, uint256 indexed newId, uint256 indexed oldId);
    event VariantResolved(uint256 indexed challengeId, bool frozen);
    event VariantDisputed(uint256 indexed challengeId);
    event PayeeChangeRequested(uint256 indexed songId, uint256 indexed writerIndex, address newPayee, uint64 applyAt);
    event PayeeChanged(uint256 indexed songId, uint256 indexed writerIndex, address newPayee);

    constructor(uint256 _challengeBond, address _arbiter) {
        challengeBond = _challengeBond;
        arbiter = _arbiter;
    }

    // ------------------------------------------------------------------
    // Registration + signing
    // ------------------------------------------------------------------

    /// @notice Register a song and its writers. Live only once every writer signs.
    function register(
        uint256 songId,
        bytes32 audioHash,
        bytes32 fpCommit,
        address[] calldata payees,
        uint32[] calldata sharesBps
    ) external {
        require(songs[songId].registeredAt == 0, "exists");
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
            SIGN_DOMAIN, block.chainid, address(this), songId, s.audioHash, s.fpCommit, s.writersDigest
        );
    }

    /// @notice A writer adds their post-quantum signature. The chain's registered
    ///         ML-DSA-87 key for the caller is fetched and must verify the sheet.
    function sign(uint256 songId, uint256 writerIndex, bytes calldata signature) external {
        Song storage s = songs[songId];
        require(s.registeredAt != 0, "no song");
        Writer storage w = writerOf[songId][writerIndex];
        require(w.payee == msg.sender, "not this writer");
        require(!w.hasSigned, "signed");

        (bool reg, uint8 alg, bytes memory pub, bool poss) = PQC_STATUS.pqcKeyStatus(msg.sender);
        require(reg && poss && alg == ALG_ML_DSA_87, "no PQ key");
        require(PQC_VERIFY.pqcVerify(pub, signature, splitSignBytes(songId)), "bad PQ sig");

        w.hasSigned = true;
        s.signedCount += 1;
        emit Signed(songId, writerIndex, msg.sender);
        if (s.signedCount == s.writerCount) {
            s.liveAt = uint64(block.timestamp);
            emit Live(songId, s.liveAt);
        }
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

    function _split(uint256 songId, uint256 amount) internal {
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

    function withdraw() external {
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
        require(sOld.liveAt < sNew.registeredAt, "old not earlier");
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
        require(sOld.liveAt < sNew.registeredAt, "old not earlier");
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
            resolved: false
        });
        emit VariantOpened(challengeId, newId, oldId);
    }

    /// @notice The copy's registrant (or anyone) marks a variant challenge as
    ///         disputed — it then cannot auto-resolve and goes to the arbiter.
    function disputeVariant(uint256 challengeId) external {
        VariantChallenge storage c = variantChallenges[challengeId];
        require(!c.resolved && c.resolveAt != 0, "no challenge");
        require(block.timestamp <= c.resolveAt, "window closed");
        c.disputed = true;
        emit VariantDisputed(challengeId);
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
        if (challengerWins) {
            _freeze(c.newId, c.oldId);
            balance[c.challenger] += c.bond;
            emit VariantResolved(challengeId, true);
        } else {
            balance[writerOf[c.newId][0].payee] += c.bond; // slash to the challenged song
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
            PAYEE_DOMAIN, block.chainid, address(this), songId, writerIndex, newPayee
        );
    }

    /// @notice Request a payout-address change. Requires the writer's ML-DSA-87
    ///         signature — a leaked classical key alone cannot do this.
    function requestPayeeChange(
        uint256 songId,
        uint256 writerIndex,
        address newPayee,
        bytes calldata signature
    ) external {
        Writer storage w = writerOf[songId][writerIndex];
        require(w.payee == msg.sender, "not this writer");
        require(newPayee != address(0), "zero payee");
        (bool reg, uint8 alg, bytes memory pub, bool poss) = PQC_STATUS.pqcKeyStatus(msg.sender);
        require(reg && poss && alg == ALG_ML_DSA_87, "no PQ key");
        require(PQC_VERIFY.pqcVerify(pub, signature, payeeSignBytes(songId, writerIndex, newPayee)), "bad PQ sig");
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
