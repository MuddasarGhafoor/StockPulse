//! Money handling.
//!
//! Every amount in StockPulse is stored as an `i64` count of **paisa**
//! (1 rupee = 100 paisa). Percentages arrive as basis points (1% = 100 bp).
//! Nothing touches floating point, so discounts and tax never drift by a paisa.

pub type Paisa = i64;

/// 1% expressed in basis points.
pub const BP_PERCENT: i64 = 100;
/// 100% expressed in basis points.
pub const BP_FULL: i64 = 10_000;

/// Round-half-up division that behaves correctly for negative numerators.
fn div_round(numerator: i128, denominator: i128) -> i64 {
    debug_assert!(denominator > 0);
    let half = denominator / 2;
    let adjusted = if numerator >= 0 {
        numerator + half
    } else {
        numerator - half
    };
    (adjusted / denominator) as i64
}

/// Apply a basis-point rate to an amount, e.g. `apply_bp(10_000_00, 1750)` is 17.5%.
pub fn apply_bp(amount: Paisa, bp: i64) -> Paisa {
    div_round(amount as i128 * bp as i128, BP_FULL as i128)
}

/// Multiply a unit price by a whole quantity.
pub fn multiply(unit: Paisa, qty: i64) -> Paisa {
    unit.saturating_mul(qty)
}

/// Convert rupees (as typed by a user) into paisa. Accepts `1,25,000.50`.
pub fn rupees_to_paisa(input: &str) -> Option<Paisa> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != ',' && *c != '₨')
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let negative = cleaned.starts_with('-');
    let cleaned = cleaned.trim_start_matches(['-', '+']);

    let (whole, frac) = match cleaned.split_once('.') {
        Some((w, f)) => (w, f),
        None => (cleaned, ""),
    };
    if !whole.chars().all(|c| c.is_ascii_digit()) && !whole.is_empty() {
        return None;
    }
    if !frac.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }

    let whole_val: i64 = if whole.is_empty() {
        0
    } else {
        whole.parse().ok()?
    };
    // Take at most two fractional digits, rounding the third.
    let mut frac_digits = frac.chars().collect::<Vec<_>>();
    frac_digits.resize(3, '0');
    let f1 = frac_digits[0].to_digit(10)? as i64;
    let f2 = frac_digits[1].to_digit(10)? as i64;
    let f3 = frac_digits[2].to_digit(10)? as i64;
    let mut paisa = whole_val.checked_mul(100)? + f1 * 10 + f2;
    if f3 >= 5 {
        paisa += 1;
    }
    Some(if negative { -paisa } else { paisa })
}

/// Format paisa as a plain decimal string, e.g. `145000.00`.
pub fn paisa_to_string(p: Paisa) -> String {
    let sign = if p < 0 { "-" } else { "" };
    let abs = p.abs();
    format!("{}{}.{:02}", sign, abs / 100, abs % 100)
}

/// Split `total` across `weights` so the parts always add up to exactly
/// `total`, however the division rounds. Used to spread a bill discount or a
/// refund over the lines of an invoice.
pub fn allocate(total: Paisa, weights: &[Paisa]) -> Vec<Paisa> {
    let sum: i128 = weights.iter().map(|w| *w as i128).sum();
    if sum <= 0 {
        let mut parts = vec![0; weights.len()];
        if let Some(first) = parts.first_mut() {
            *first = total;
        }
        return parts;
    }
    let (mut seen, mut given) = (0i128, 0i128);
    weights
        .iter()
        .map(|w| {
            seen += *w as i128;
            let upto = total as i128 * seen / sum;
            let part = upto - given;
            given = upto;
            part as Paisa
        })
        .collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn allocation_never_loses_a_paisa() {
        assert_eq!(super::allocate(100, &[1, 1, 1]), vec![33, 33, 34]);
        assert_eq!(super::allocate(90, &[50, 50]), vec![45, 45]);
        assert_eq!(super::allocate(7, &[0, 0]), vec![7, 0]);
        assert!(super::allocate(7, &[]).is_empty());
        let parts = super::allocate(171_999_99, &[95_000_00, 98_000_01, 3]);
        assert_eq!(parts.iter().sum::<i64>(), 171_999_99);
    }

    use super::*;

    #[test]
    fn parses_rupee_input() {
        assert_eq!(rupees_to_paisa("145000"), Some(14_500_000));
        assert_eq!(rupees_to_paisa("1,45,000.50"), Some(14_500_050));
        assert_eq!(rupees_to_paisa("0.005"), Some(1)); // rounds up
        assert_eq!(rupees_to_paisa(""), None);
        assert_eq!(rupees_to_paisa("abc"), None);
    }

    #[test]
    fn percentage_is_exact() {
        // 17.5% of 1,000.00 is exactly 175.00 - no float drift.
        assert_eq!(apply_bp(100_000, 1750), 17_500);
        // A 3-way split of 100.00 rounds half-up per line.
        assert_eq!(apply_bp(10_000, 3333), 3_333);
    }

    #[test]
    fn formats_paisa() {
        assert_eq!(paisa_to_string(14_500_050), "145000.50");
        assert_eq!(paisa_to_string(-5), "-0.05");
        assert_eq!(paisa_to_string(0), "0.00");
    }
}
