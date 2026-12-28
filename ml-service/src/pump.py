"""Causal critical-stage decision for the existing five-class pump forest."""
import numpy as np


def rolling_z(z, window):
    """Trailing mean, with NaN during warm-up. Supply one continuous stream."""
    z = np.asarray(z, dtype=float)
    out = np.full(len(z), np.nan)
    if len(z) >= window:
        out[window-1:] = np.convolve(z, np.ones(window)/window, mode="valid")
    return out


def decide(probabilities, means, threshold):
    """Use the original forest for stages 0-3 and during warm-up."""
    stage = probabilities[:, :4].argmax(axis=1)
    return np.where(np.isnan(means), probabilities.argmax(axis=1),
                    np.where(means >= threshold, 4, stage))
