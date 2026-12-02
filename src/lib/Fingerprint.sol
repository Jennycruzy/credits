// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Fingerprint
/// @notice On-chain acoustic-fingerprint comparison for CREDITS.
/// A fingerprint is a Chromaprint vector: an array of 32-bit frames. Two songs
/// match when the bit-error-rate (BER) between their frames, at some alignment,
/// is below a threshold. The contract stores only keccak(frames); the full
/// frames are supplied in calldata at challenge time and checked against it.
library Fingerprint {
    /// @dev Upper bound on frames to keep a challenge's gas bounded.
    uint256 internal constant MAX_FRAMES = 2048;
    /// @dev A match needs at least this many aligned frames (~8 s of audio),
    ///      so a chosen offset with a tiny overlap cannot fake a match.
    uint256 internal constant MIN_OVERLAP = 64;

    /// @notice keccak commitment of a frame array, as stored on registration.
    function commit(uint32[] calldata frames) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(frames));
    }

    /// @notice Population count of a 32-bit word (SWAR, multiply-free so the
    ///         byte sums stay inside uint32 and the result is a true 0..32).
    function popcount32(uint32 x) internal pure returns (uint256) {
        unchecked {
            x = x - ((x >> 1) & 0x55555555);
            x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
            x = (x + (x >> 4)) & 0x0f0f0f0f;
            x = x + (x >> 8);
            x = x + (x >> 16);
            return x & 0x3f;
        }
    }

    /// @notice Bit-error-rate between `a` and `b`, in basis points (0..10000),
    ///         comparing a[i] against b[i + offset] over the valid overlap.
    /// @dev Returns 10000 (max, never a match) when fewer than MIN_OVERLAP
    ///      frames overlap.
    function berBps(uint32[] calldata a, uint32[] calldata b, int256 offset)
        internal
        pure
        returns (uint256)
    {
        require(a.length <= MAX_FRAMES && b.length <= MAX_FRAMES, "fp: too long");
        uint256 diff;
        uint256 count;
        unchecked {
            for (uint256 i = 0; i < a.length; i++) {
                int256 j = int256(i) + offset;
                if (j < 0 || uint256(j) >= b.length) continue;
                diff += popcount32(a[i] ^ b[uint256(j)]);
                count++;
            }
        }
        if (count < MIN_OVERLAP) return 10000;
        return (diff * 10000) / (count * 32);
    }
}
