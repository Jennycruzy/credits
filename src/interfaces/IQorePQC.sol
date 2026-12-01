// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice QoreChain post-quantum precompiles.
/// pqcVerify lives at 0x..0A01, pqcKeyStatus at 0x..0A02.
interface IQorePQC {
    /// @return ok True when `signature` is a valid ML-DSA-87 signature of
    ///         `message` under `pubkey`.
    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool ok);

    /// @return registered  Whether `account` has a post-quantum key on chain.
    /// @return algorithmId  The key's algorithm (1 = ML-DSA-87 / Dilithium-5).
    /// @return pubkey       The registered public key.
    /// @return possessionProven Whether a proof of possession was recorded.
    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}
