#ifndef SORAOTO_GRAND_BRIDGE_TERMINATION_MATH_H
#define SORAOTO_GRAND_BRIDGE_TERMINATION_MATH_H

#include <float.h>

typedef struct {
  double string_impedance_sum;
  double weighted_incident_velocity;
  double board_velocity;
  double normalized_mobility;
} GrandBridgeTerminationInput;

typedef struct {
  double effective_impedance;
  double bridge_velocity;
  double bridge_force;
  int valid;
} GrandBridgeTerminationResult;

static inline int grand_bridge_termination_finite(double value) {
  return value == value && value <= DBL_MAX && value >= -DBL_MAX;
}

/* The profile mobility is dimensionless and normalized to the active string
   port. A small mobility therefore produces the high-impedance, fixed-end
   limit while retaining the power-conjugate moving-board solve. */
static inline GrandBridgeTerminationResult grand_bridge_termination_solve(
    GrandBridgeTerminationInput in) {
  GrandBridgeTerminationResult out = {0.0, 0.0, 0.0, 0};
  if (!grand_bridge_termination_finite(in.string_impedance_sum) ||
      !grand_bridge_termination_finite(in.weighted_incident_velocity) ||
      !grand_bridge_termination_finite(in.board_velocity) ||
      !grand_bridge_termination_finite(in.normalized_mobility) ||
      !(in.string_impedance_sum > 0.0) ||
      !(in.normalized_mobility > 0.0)) {
    return out;
  }

  const double effective_impedance =
      in.string_impedance_sum / in.normalized_mobility;
  const double denominator = in.string_impedance_sum + effective_impedance;
  const double numerator =
      2.0 * in.weighted_incident_velocity +
      effective_impedance * in.board_velocity;
  if (!grand_bridge_termination_finite(effective_impedance) ||
      !(effective_impedance > 0.0) ||
      !grand_bridge_termination_finite(denominator) || !(denominator > 0.0) ||
      !grand_bridge_termination_finite(numerator)) {
    return out;
  }

  const double bridge_velocity = numerator / denominator;
  const double bridge_force =
      effective_impedance * (bridge_velocity - in.board_velocity);
  if (!grand_bridge_termination_finite(bridge_velocity) ||
      !grand_bridge_termination_finite(bridge_force)) {
    return out;
  }

  out.effective_impedance = effective_impedance;
  out.bridge_velocity = bridge_velocity;
  out.bridge_force = bridge_force;
  out.valid = 1;
  return out;
}

#endif
