#ifndef SORAOTO_GRAND_CONTACT_MATH_H
#define SORAOTO_GRAND_CONTACT_MATH_H

#include <float.h>

typedef struct {
  double compression;
  double hammer_velocity;
  double incident_velocity;
  double impedance_sum;
  double mass;
  double dt;
  double compression_scale;
  double compression_cap;
  double force_scale;
  double stiffness;
  double hardness;
  double exponent_soft;
  double exponent_hard;
  double loss_coefficient;
  double loss_min;
  double loss_max;
} GrandContactInput;

typedef struct {
  double compression;
  double hammer_velocity;
  double force;
  double relative_velocity;
  double elastic_force;
  double energy_residual;
  int separated;
  int valid;
} GrandContactResult;

static inline int grand_contact_finite(double value) {
  return value == value && value <= DBL_MAX && value >= -DBL_MAX;
}

static inline double grand_contact_clamp(double value, double low, double high) {
  return value < low ? low : (value > high ? high : value);
}

static inline double grand_contact_abs(double value) {
  return value < 0.0 ? -value : value;
}

static inline double grand_contact_max(double left, double right) {
  return left > right ? left : right;
}

static inline void grand_contact_power_coefficients(
    double hardness, double exponent_soft, double exponent_hard,
    double *coefficient2, double *coefficient3, double *coefficient4) {
  double soft2 = 0.0, soft3 = 0.0, soft4 = 0.0;
  double hard2 = 0.0, hard3 = 0.0, hard4 = 0.0;
  if (exponent_soft < 3.0) {
    soft2 = 3.0 - exponent_soft;
    soft3 = exponent_soft - 2.0;
  } else {
    soft3 = 4.0 - exponent_soft;
    soft4 = exponent_soft - 3.0;
  }
  if (exponent_hard < 3.0) {
    hard2 = 3.0 - exponent_hard;
    hard3 = exponent_hard - 2.0;
  } else {
    hard3 = 4.0 - exponent_hard;
    hard4 = exponent_hard - 3.0;
  }
  *coefficient2 = (1.0 - hardness) * soft2 + hardness * hard2;
  *coefficient3 = (1.0 - hardness) * soft3 + hardness * hard3;
  *coefficient4 = (1.0 - hardness) * soft4 + hardness * hard4;
}

static inline double grand_contact_force_at(
    double compression, double compression_scale, double compression_cap,
    double stiffness_product, double coefficient2, double coefficient3,
    double coefficient4) {
  if (compression <= 0.0 || stiffness_product == 0.0) return 0.0;
  double cap_x = compression_scale * compression_cap;
  if (!grand_contact_finite(cap_x) || !(cap_x > 0.0)) return 0.0;
  double q = compression >= cap_x ? compression_cap :
      compression / compression_scale;
  if (!grand_contact_finite(q)) return 0.0;
  q = grand_contact_clamp(q, 0.0, compression_cap);
  double q2 = q * q;
  double q3 = q2 * q;
  double q4 = q2 * q2;
  return stiffness_product *
         (coefficient2 * q2 + coefficient3 * q3 + coefficient4 * q4);
}

static inline double grand_contact_potential_at(
    double compression, double compression_scale, double compression_cap,
    double stiffness_product, double coefficient2, double coefficient3,
    double coefficient4) {
  if (compression <= 0.0 || stiffness_product == 0.0) return 0.0;
  double cap_x = compression_scale * compression_cap;
  double inside = compression < cap_x ? compression : cap_x;
  double q = inside / compression_scale;
  double q2 = q * q;
  double q3 = q2 * q;
  double q4 = q2 * q2;
  double q5 = q4 * q;
  double potential = stiffness_product * compression_scale *
      (coefficient2 * q3 / 3.0 + coefficient3 * q4 / 4.0 +
       coefficient4 * q5 / 5.0);
  if (compression > cap_x) {
    potential += grand_contact_force_at(
        cap_x, compression_scale, compression_cap, stiffness_product,
        coefficient2, coefficient3, coefficient4) * (compression - cap_x);
  }
  return potential;
}

static inline double grand_contact_poly_average(
    double q0, double q1, double coefficient2, double coefficient3,
    double coefficient4) {
  double q02 = q0 * q0, q03 = q02 * q0, q04 = q02 * q02;
  double q12 = q1 * q1, q13 = q12 * q1, q14 = q12 * q12;
  double mean2 = (q12 + q1 * q0 + q02) / 3.0;
  double mean3 = (q13 + q12 * q0 + q1 * q02 + q03) / 4.0;
  double mean4 = (q14 + q13 * q0 + q12 * q02 + q1 * q03 + q04) / 5.0;
  return coefficient2 * mean2 + coefficient3 * mean3 + coefficient4 * mean4;
}

/* Evaluate the secant as a length-weighted force average.  The power means
   use finite sums, avoiding subtraction of nearly equal antiderivatives. */
static inline double grand_contact_secant(
    double x, double y, double compression_scale, double compression_cap,
    double stiffness_product, double coefficient2, double coefficient3,
    double coefficient4, int *valid) {
  *valid = 0;
  if (!grand_contact_finite(x) || !grand_contact_finite(y) ||
      !grand_contact_finite(compression_scale) ||
      !grand_contact_finite(compression_cap) ||
      !grand_contact_finite(stiffness_product) ||
      !grand_contact_finite(coefficient2) ||
      !grand_contact_finite(coefficient3) ||
      !grand_contact_finite(coefficient4) || !(compression_scale > 0.0) ||
      !(compression_cap > 0.0) || stiffness_product < 0.0) {
    return 0.0;
  }
  double cap_x = compression_scale * compression_cap;
  if (!grand_contact_finite(cap_x) || !(cap_x > 0.0)) return 0.0;
  if (x == y) {
    double force = grand_contact_force_at(
        x, compression_scale, compression_cap, stiffness_product,
        coefficient2, coefficient3, coefficient4);
    if (!grand_contact_finite(force)) return 0.0;
    *valid = 1;
    return force;
  }
  double lo = x < y ? x : y;
  double hi = x < y ? y : x;
  double width = hi - lo;
  if (!(width > 0.0) || !grand_contact_finite(width)) return 0.0;
  double integral = 0.0;
  double a = lo > 0.0 ? lo : 0.0;
  double b = hi < cap_x ? hi : cap_x;
  if (b > a) {
    double segment = b - a;
    double average = grand_contact_poly_average(
        a / compression_scale, b / compression_scale, coefficient2,
        coefficient3, coefficient4);
    double contribution = segment * stiffness_product * average;
    if (!grand_contact_finite(segment) || !grand_contact_finite(average) ||
        !grand_contact_finite(contribution)) return 0.0;
    integral += contribution;
    if (!grand_contact_finite(integral)) return 0.0;
  }
  a = lo > cap_x ? lo : cap_x;
  b = hi;
  if (b > a) {
    double segment = b - a;
    double cap_force = grand_contact_force_at(
        cap_x, compression_scale, compression_cap, stiffness_product,
        coefficient2, coefficient3, coefficient4);
    double contribution = segment * cap_force;
    if (!grand_contact_finite(segment) || !grand_contact_finite(cap_force) ||
        !grand_contact_finite(contribution)) return 0.0;
    integral += contribution;
    if (!grand_contact_finite(integral)) return 0.0;
  }
  double secant = integral / width;
  if (!grand_contact_finite(secant)) return 0.0;
  *valid = 1;
  return secant;
}

static inline GrandContactResult grand_contact_step(GrandContactInput in) {
  GrandContactResult out = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0};
  const double values[] = {
      in.compression, in.hammer_velocity, in.incident_velocity,
      in.impedance_sum, in.mass, in.dt, in.compression_scale,
      in.compression_cap, in.force_scale, in.stiffness, in.hardness,
      in.exponent_soft, in.exponent_hard, in.loss_coefficient,
      in.loss_min, in.loss_max};
  for (unsigned int i = 0; i < sizeof(values) / sizeof(values[0]); ++i) {
    if (!grand_contact_finite(values[i])) return out;
  }
  if (in.compression < 0.0 || !(in.impedance_sum > 0.0) ||
      !(in.mass > 0.0) || !(in.dt > 0.0) ||
      !(in.compression_scale > 0.0) || !(in.compression_cap > 0.0) ||
      in.force_scale < 0.0 || in.stiffness < 0.0 ||
      in.hardness < 0.0 || in.hardness > 1.0 ||
      in.exponent_soft < 2.0 || in.exponent_soft > 4.0 ||
      in.exponent_hard < 2.0 || in.exponent_hard > 4.0 ||
      in.loss_coefficient < 0.0 || in.loss_min < 0.0 ||
      in.loss_min > 1.0 || in.loss_max < 1.0 ||
      in.loss_min > in.loss_max) {
    return out;
  }

  double coefficient2, coefficient3, coefficient4;
  grand_contact_power_coefficients(in.hardness, in.exponent_soft,
                                   in.exponent_hard, &coefficient2,
                                   &coefficient3, &coefficient4);
  double stiffness_product = in.force_scale * in.stiffness;
  double cap_x = in.compression_scale * in.compression_cap;
  double upper = grand_contact_force_at(
      cap_x, in.compression_scale, in.compression_cap, stiffness_product,
      coefficient2, coefficient3, coefficient4) * in.loss_max;
  double force_coefficient = in.dt / (2.0 * in.mass) +
                             1.0 / (2.0 * in.impedance_sum);
  if (!grand_contact_finite(stiffness_product) ||
      !grand_contact_finite(cap_x) || !(cap_x > 0.0) ||
      !grand_contact_finite(upper) ||
      !grand_contact_finite(force_coefficient) || upper < 0.0) {
    return out;
  }

  double zero_relative = in.hammer_velocity - in.incident_velocity;
  double zero_trial = in.compression + in.dt * zero_relative;
  int zero_gradient_valid = 0;
  double zero_gradient = grand_contact_secant(
      in.compression, zero_trial, in.compression_scale, in.compression_cap,
      stiffness_product, coefficient2, coefficient3, coefficient4,
      &zero_gradient_valid);
  double zero_loss_unclamped = 1.0 + in.loss_coefficient * zero_relative;
  if (!grand_contact_finite(zero_loss_unclamped)) return out;
  double zero_loss = grand_contact_clamp(zero_loss_unclamped, in.loss_min,
                                         in.loss_max);
  double zero_rhs = zero_gradient * zero_loss;
  if (!grand_contact_finite(zero_trial) || !zero_gradient_valid ||
      !grand_contact_finite(zero_gradient) ||
      !grand_contact_finite(zero_loss) || !grand_contact_finite(zero_rhs) ||
      zero_rhs < 0.0 || zero_rhs > upper + 1.0e-12 * (upper + 1.0)) {
    return out;
  }

  double force = 0.0;
  if (zero_rhs != 0.0 && upper != 0.0) {
    double low = 0.0, high = upper;
    for (int iteration = 0; iteration < 40; ++iteration) {
      double trial_force = low + (high - low) * 0.5;
      double relative = zero_relative - force_coefficient * trial_force;
      double trial_compression = in.compression + in.dt * relative;
      int gradient_valid = 0;
      double gradient = grand_contact_secant(
          in.compression, trial_compression, in.compression_scale,
          in.compression_cap, stiffness_product, coefficient2, coefficient3,
          coefficient4, &gradient_valid);
      double loss_unclamped = 1.0 + in.loss_coefficient * relative;
      if (!grand_contact_finite(loss_unclamped) || !gradient_valid) return out;
      double loss = grand_contact_clamp(loss_unclamped, in.loss_min,
                                        in.loss_max);
      double rhs = gradient * loss;
      double residual = trial_force - rhs;
      if (!grand_contact_finite(relative) ||
          !grand_contact_finite(trial_compression) ||
          !grand_contact_finite(gradient) || !grand_contact_finite(loss) ||
          !grand_contact_finite(rhs) || !grand_contact_finite(residual) ||
          rhs < 0.0) {
        return out;
      }
      if (residual < 0.0) low = trial_force;
      else high = trial_force;
    }
    force = low + (high - low) * 0.5;
  }

  double relative = zero_relative - force_coefficient * force;
  double trial_compression = in.compression + in.dt * relative;
  int gradient_valid = 0;
  double gradient = grand_contact_secant(
      in.compression, trial_compression, in.compression_scale,
      in.compression_cap, stiffness_product, coefficient2, coefficient3,
      coefficient4, &gradient_valid);
  double loss_unclamped = 1.0 + in.loss_coefficient * relative;
  if (!grand_contact_finite(loss_unclamped) || !gradient_valid) return out;
  double loss = grand_contact_clamp(loss_unclamped, in.loss_min,
                                    in.loss_max);
  double rhs = gradient * loss;
  double force_residual = force - rhs;
  double hammer_velocity = in.hammer_velocity - in.dt * force / in.mass;
  double old_potential = grand_contact_potential_at(
      in.compression, in.compression_scale, in.compression_cap,
      stiffness_product, coefficient2, coefficient3, coefficient4);
  double new_potential = grand_contact_potential_at(
      trial_compression, in.compression_scale, in.compression_cap,
      stiffness_product, coefficient2, coefficient3, coefficient4);
  double delta_hammer = 0.5 * in.mass *
      (hammer_velocity * hammer_velocity -
       in.hammer_velocity * in.hammer_velocity) +
      new_potential - old_potential;
  double wave_power = in.dt * force *
      (in.incident_velocity + force / (2.0 * in.impedance_sum));
  double dissipation = in.dt * (force - gradient) * relative;
  double energy_residual = delta_hammer + wave_power + dissipation;
  double energy_scale = 0.5 * in.mass * in.hammer_velocity *
                        in.hammer_velocity + old_potential;
  double energy_terms = grand_contact_abs(delta_hammer) +
                        grand_contact_abs(wave_power) +
                        grand_contact_abs(dissipation);
  if (!grand_contact_finite(relative) ||
      !grand_contact_finite(trial_compression) ||
      !gradient_valid || !grand_contact_finite(gradient) ||
      !grand_contact_finite(loss) ||
      !grand_contact_finite(rhs) || !grand_contact_finite(force_residual) ||
      !grand_contact_finite(hammer_velocity) ||
      !grand_contact_finite(old_potential) ||
      !grand_contact_finite(new_potential) ||
      !grand_contact_finite(delta_hammer) || !grand_contact_finite(wave_power) ||
      !grand_contact_finite(dissipation) ||
      !grand_contact_finite(energy_residual) ||
      !grand_contact_finite(energy_scale) ||
      !grand_contact_finite(energy_terms) || force < 0.0 || gradient < 0.0 ||
      grand_contact_abs(force_residual) > 1.0e-7 * (upper > 1.0 ? upper : 1.0) ||
      grand_contact_abs(energy_residual) >
          1.0e-7 * grand_contact_max(1.0e-9,
              grand_contact_max(energy_terms, energy_scale))) {
    return out;
  }

  out.force = force;
  out.relative_velocity = relative;
  out.elastic_force = gradient;
  out.energy_residual = energy_residual;
  out.separated = trial_compression <= 0.0 && relative <= 0.0;
  out.compression = out.separated ? 0.0 :
      (trial_compression > 0.0 ? trial_compression : 0.0);
  out.hammer_velocity = hammer_velocity;
  out.valid = 1;
  return out;
}

#endif
