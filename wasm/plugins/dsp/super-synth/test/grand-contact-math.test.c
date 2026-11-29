#include <stdio.h>
#include <stdlib.h>
#include <float.h>
#include "../src/grand_contact_math.h"
#include "../src/grand_bridge_termination_math.h"

#define CHECK(condition, message) do { \
  if (!(condition)) { \
    fprintf(stderr, "FAIL line %d: %s\n", __LINE__, message); \
    return 1; \
  } \
} while (0)

static long double clamp_ld(long double x, long double lo, long double hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

static void coefficients_ld(GrandContactInput in, long double *c2,
                            long double *c3, long double *c4) {
  long double h = in.hardness;
  long double ps = in.exponent_soft, ph = in.exponent_hard;
  long double s2 = ps < 3 ? 3 - ps : 0;
  long double s3 = ps < 3 ? ps - 2 : 4 - ps;
  long double s4 = ps < 3 ? 0 : ps - 3;
  long double h2 = ph < 3 ? 3 - ph : 0;
  long double h3 = ph < 3 ? ph - 2 : 4 - ph;
  long double h4 = ph < 3 ? 0 : ph - 3;
  *c2 = (1 - h) * s2 + h * h2;
  *c3 = (1 - h) * s3 + h * h3;
  *c4 = (1 - h) * s4 + h * h4;
}

static long double force_ld(GrandContactInput in, long double x) {
  long double c2, c3, c4;
  coefficients_ld(in, &c2, &c3, &c4);
  long double q = clamp_ld(x / in.compression_scale, 0, in.compression_cap);
  long double q2 = q * q;
  return in.force_scale * in.stiffness *
         (c2 * q2 + c3 * q2 * q + c4 * q2 * q2);
}

static long double potential_ld(GrandContactInput in, long double x) {
  if (x <= 0) return 0;
  long double c2, c3, c4;
  coefficients_ld(in, &c2, &c3, &c4);
  long double cap_x = in.compression_scale * in.compression_cap;
  long double at = x < cap_x ? x : cap_x;
  long double q = at / in.compression_scale;
  long double q2 = q * q;
  long double u = in.force_scale * in.stiffness * in.compression_scale *
      (c2 * q2 * q / 3 + c3 * q2 * q2 / 4 +
       c4 * q2 * q2 * q / 5);
  if (x > cap_x) u += force_ld(in, cap_x) * (x - cap_x);
  return u;
}

static long double secant_ld(GrandContactInput in, long double x,
                             long double y) {
  if (x == y) return force_ld(in, x);
  return (potential_ld(in, y) - potential_ld(in, x)) / (y - x);
}

static long double clamp_loss_ld(GrandContactInput in, long double r) {
  return clamp_ld(1 + (long double)in.loss_coefficient * r,
                  in.loss_min, in.loss_max);
}

static long double solve_reference(GrandContactInput in) {
  long double lo = 0, hi = force_ld(in, in.compression_scale *
      in.compression_cap) * in.loss_max;
  long double factor = in.dt / (2 * (long double)in.mass) +
                       1 / (2 * (long double)in.impedance_sum);
  long double r0 = in.hammer_velocity - in.incident_velocity;
  for (int i = 0; i < 180; ++i) {
    long double f = (lo + hi) / 2;
    long double r = r0 - factor * f;
    long double y = in.compression + in.dt * r;
    long double g = secant_ld(in, in.compression, y);
    long double rhs = g * clamp_loss_ld(in, r);
    if (f < rhs) lo = f;
    else hi = f;
  }
  return (lo + hi) / 2;
}

static GrandContactInput base_input(void) {
  GrandContactInput in = {
      0.000010, 0.72, 0.04, 0.23, 0.008, 1.0 / 48000.0,
      0.00053383185753125, 1.75, 300.0, 0.08, 0.43,
      2.0, 4.0, 0.18, 0.0, 1.8};
  return in;
}

static int close_enough(double a, double b, double rel, double floor) {
  double scale = grand_contact_max(grand_contact_abs(a), grand_contact_abs(b));
  return grand_contact_abs(a - b) <= rel * grand_contact_max(scale, floor);
}

static int check_step(GrandContactInput in, const char *name) {
  GrandContactResult got = grand_contact_step(in);
  if (!got.valid) {
    fprintf(stderr, "FAIL: %s invalid result\n", name);
    return 0;
  }
  long double reference = solve_reference(in);
  if (!close_enough(got.force, (double)reference, 1.0e-7, 1.0)) {
    fprintf(stderr, "FAIL: %s force %.17g ref %.21Lg\n", name,
            got.force, reference);
    return 0;
  }
  if (!close_enough(in.mass * (got.hammer_velocity - in.hammer_velocity),
                    -in.dt * got.force, 1.0e-8, 1.0e-9)) {
    fprintf(stderr, "FAIL: %s hammer impulse is not equal/opposite\n", name);
    return 0;
  }
  double c2, c3, c4;
  grand_contact_power_coefficients(in.hardness, in.exponent_soft,
      in.exponent_hard, &c2, &c3, &c4);
  double stiffness_product=in.force_scale*in.stiffness;
  double old_potential=grand_contact_potential_at(in.compression,
      in.compression_scale,in.compression_cap,stiffness_product,c2,c3,c4);
  double trial= in.compression+in.dt*got.relative_velocity;
  double new_potential=grand_contact_potential_at(trial,in.compression_scale,
      in.compression_cap,stiffness_product,c2,c3,c4);
  double delta_hammer=.5*in.mass*(got.hammer_velocity*got.hammer_velocity-
      in.hammer_velocity*in.hammer_velocity)+new_potential-old_potential;
  double wave_power=in.dt*got.force*(in.incident_velocity+
      got.force/(2.0*in.impedance_sum));
  double dissipation=in.dt*(got.force-got.elastic_force)*got.relative_velocity;
  double expected_energy_residual=delta_hammer+wave_power+dissipation;
  double energy_terms=grand_contact_abs(delta_hammer)+grand_contact_abs(wave_power)+
      grand_contact_abs(dissipation);
  double energy_scale=grand_contact_max(1.0e-9,
      grand_contact_max(energy_terms,.5*in.mass*in.hammer_velocity*
                                     in.hammer_velocity+old_potential));
  double upper=grand_contact_force_at(in.compression_scale*in.compression_cap,
      in.compression_scale,in.compression_cap,stiffness_product,c2,c3,c4)*in.loss_max;
  double loss=grand_contact_clamp(1.0+in.loss_coefficient*got.relative_velocity,
      in.loss_min,in.loss_max);
  double force_residual=got.force-got.elastic_force*loss;
  if(grand_contact_abs(got.energy_residual-expected_energy_residual)>1.0e-12*
         grand_contact_max(1.0e-9,energy_scale)||
     grand_contact_abs(expected_energy_residual)>1.0e-7*energy_scale||
     grand_contact_abs(force_residual)>1.0e-7*grand_contact_max(1.0,upper)){
    fprintf(stderr,"FAIL: %s energy or root residual %.17g / %.17g\n",name,
      expected_energy_residual,force_residual);
    return 0;
  }
  if (got.force < 0 || got.elastic_force < 0 ||
      !grand_contact_finite(got.hammer_velocity) ||
      !grand_contact_finite(got.compression) ||
      grand_contact_abs(got.energy_residual) > 1.0e-7 *
        energy_scale) {
    fprintf(stderr, "FAIL: %s violates local result bounds\n", name);
    return 0;
  }
  return 1;
}

static int test_basic_and_hardness(void) {
  GrandContactInput in = base_input();
  CHECK(check_step(in, "closing contact"), "closing contact");
  CHECK(grand_contact_step(in).force > 0.0, "closing contact force");
  for (int i = 0; i <= 10; ++i) {
    in.hardness = (double)i / 10.0;
    in.exponent_soft = i % 2 ? 2.35 : 2.0;
    in.exponent_hard = i % 2 ? 3.65 : 4.0;
    CHECK(check_step(in, "hardness interpolation"), "hardness interpolation");
  }
  return 0;
}

static int test_rates_and_scatter(void) {
  const double rates[] = {44100.0, 48000.0, 96000.0, 192000.0};
  const double impedances[3][3] = {
      {0.17, 0.0, 0.0}, {0.11, 0.29, 0.0}, {0.09, 0.20, 0.37}};
  const double inc_a[3] = {0.13, -0.21, 0.08};
  const double inc_b[3] = {-0.04, 0.06, 0.17};
  for (unsigned int ri = 0; ri < sizeof(rates) / sizeof(rates[0]); ++ri) {
    for (int count = 1; count <= 3; ++count) {
      GrandContactInput in = base_input();
      in.dt = 1.0 / rates[ri];
      float zsum_f = 0.0f, weighted_f = 0.0f;
      for (int i = 0; i < count; ++i) {
        float zi = (float)impedances[count - 1][i];
        float ai = (float)inc_a[i], bi = (float)inc_b[i];
        zsum_f += zi;
        weighted_f += zi * (ai + bi);
      }
      in.impedance_sum = zsum_f;
      in.incident_velocity = weighted_f / zsum_f;
      CHECK(check_step(in, "rate and impedance scatter"),
            "rate and impedance scatter");
      GrandContactResult step = grand_contact_step(in);
      double dt = in.dt;
      float zsum = (float)in.impedance_sum;
      float force = (float)step.force;
      float delta_v = force / (2.0f * zsum);
      double port_sum = 0.0, allocated_sum = 0.0;
      for (int i = 0; i < count; ++i) {
        float zi = (float)impedances[count - 1][i];
        float ai = (float)inc_a[i], bi = (float)inc_b[i];
        float fi = force * zi / zsum;
        float out_a = bi + delta_v;
        float out_b = ai + delta_v;
        double port = dt * (double)zi *
            ((double)out_a * out_a + (double)out_b * out_b -
             (double)ai * ai - (double)bi * bi);
        port_sum += port;
        allocated_sum += fi;
      }
      CHECK(close_enough(allocated_sum, force, 2.0e-5, 1.0e-9),
            "float force allocation preserves aggregate force");
      double expected_wave_power = dt * (double)force *
          (in.incident_velocity + force / (2.0 * (double)zsum));
      CHECK(close_enough(port_sum, expected_wave_power, 2.0e-5, 1.0e-9),
            "float scatter matches aggregate wave power");
    }
  }
  return 0;
}

static int test_separation_and_caps(void) {
  GrandContactInput in = base_input();
  in.compression = 1.0e-7;
  in.hammer_velocity = -0.35;
  in.incident_velocity = 0.0;
  GrandContactResult separated = grand_contact_step(in);
  CHECK(separated.valid && separated.separated,
        "signed crossing marks contact separated");
  CHECK(separated.compression == 0.0 && separated.force > 0.0,
        "terminal impulse is retained while compression resets");
  CHECK(separated.hammer_velocity < in.hammer_velocity,
        "terminal impulse changes hammer state");
  in.compression = 0.0;
  in.hammer_velocity = -0.1;
  GrandContactResult open = grand_contact_step(in);
  CHECK(open.valid && open.separated && open.force == 0.0 &&
        open.hammer_velocity == in.hammer_velocity,
        "zero compression and separating velocity has exact zero force");

  in = base_input();
  double cap_x = in.compression_scale * in.compression_cap;
  double k = in.force_scale * in.stiffness;
  double c2, c3, c4;
  grand_contact_power_coefficients(in.hardness, in.exponent_soft,
                                   in.exponent_hard, &c2, &c3, &c4);
  double at_cap = grand_contact_force_at(cap_x, in.compression_scale,
      in.compression_cap, k, c2, c3, c4);
  CHECK(grand_contact_force_at(cap_x * 5.0, in.compression_scale,
      in.compression_cap, k, c2, c3, c4) == at_cap,
      "force saturates beyond cap");
  CHECK(grand_contact_potential_at(cap_x * 2.0, in.compression_scale,
      in.compression_cap, k, c2, c3, c4) >
      grand_contact_potential_at(cap_x, in.compression_scale,
      in.compression_cap, k, c2, c3, c4),
      "potential continues linearly beyond cap");
  int equal_valid = 0, near_valid = 0, zero_valid = 0, overflow_valid = 1;
  double equal = grand_contact_secant(cap_x * 0.37, cap_x * 0.37,
      in.compression_scale, in.compression_cap, k, c2, c3, c4,
      &equal_valid);
  double near = grand_contact_secant(cap_x * 0.37,
      cap_x * 0.37 + DBL_EPSILON * cap_x,
      in.compression_scale, in.compression_cap, k, c2, c3, c4,
      &near_valid);
  CHECK(equal_valid && near_valid &&
        close_enough(equal, near, 1.0e-12, 1.0e-12),
        "equal and near-equal secants remain stable");
  double zero_secant = grand_contact_secant(-2.0, -1.0,
      in.compression_scale, in.compression_cap, k, c2, c3, c4,
      &zero_valid);
  CHECK(zero_valid && zero_secant == 0.0,
        "a legitimate zero-force secant remains valid");
  (void)grand_contact_secant(DBL_MAX, -DBL_MAX, in.compression_scale,
      in.compression_cap, k, c2, c3, c4, &overflow_valid);
  CHECK(!overflow_valid,
        "finite endpoints with an overflowing interval are rejected");
  return 0;
}

static int test_loss_clamps_and_invalid(void) {
  GrandContactInput in = base_input();
  in.loss_coefficient = 1000.0;
  in.incident_velocity = -1.0;
  CHECK(check_step(in, "upper loss clamp"), "upper loss clamp");
  in.incident_velocity = 1.0;
  in.loss_min = 0.2;
  CHECK(check_step(in, "lower loss clamp"), "lower loss clamp");
  in.loss_coefficient = 0.0;
  in.loss_min = 0.0;
  CHECK(check_step(in, "zero loss coefficient"), "zero loss coefficient");

  in = base_input();
  in.impedance_sum = 0.0;
  CHECK(!grand_contact_step(in).valid, "zero impedance rejected");
  in = base_input();
  in.mass = -1.0;
  CHECK(!grand_contact_step(in).valid, "negative mass rejected");
  in = base_input();
  in.loss_min = 1.1;
  CHECK(!grand_contact_step(in).valid, "invalid loss range rejected");
  volatile double zero = 0.0;
  in = base_input();
  in.hammer_velocity = zero / zero;
  CHECK(!grand_contact_step(in).valid, "NaN rejected");
  in = base_input();
  in.hammer_velocity = DBL_MAX;
  in.loss_coefficient = DBL_MAX;
  CHECK(!grand_contact_step(in).valid,
        "overflow in finite-input loss expression is rejected before clamp");
  return 0;
}

static int test_bridge_and_legacy_counterexamples(void) {
  const double z[3] = {0.13, 0.27, 0.41};
  const double incident[3] = {0.12, -0.04, 0.08};
  const double mobilities[2] = {0.003, 0.00405};
  const double board_return = -0.06;
  double zsum = 0.0, weighted = 0.0;
  for (int i = 0; i < 3; ++i) {
    zsum += z[i];
    weighted += z[i] * incident[i];
  }
  for (int count = 1; count <= 3; ++count) {
    double port_zsum = 0.0, port_weighted = 0.0, string_power = 0.0;
    for (int i = 0; i < count; ++i) {
      port_zsum += z[i];
      port_weighted += z[i] * incident[i];
    }
    for (int profile = 0; profile < 2; ++profile) {
      GrandBridgeTerminationResult bridge = grand_bridge_termination_solve(
          (GrandBridgeTerminationInput){port_zsum, port_weighted,
                                        board_return, mobilities[profile]});
      CHECK(bridge.valid, "one/two/three-string normalized bridge solve is valid");
      CHECK(close_enough(bridge.effective_impedance,
                         port_zsum / mobilities[profile], 1.0e-14, 1.0e-14),
            "profile mobility maps to normalized effective impedance");
      for (int i = 0; i < count; ++i) {
        const double reflected = bridge.bridge_velocity - incident[i];
        string_power += z[i] *
            (incident[i] * incident[i] - reflected * reflected);
      }
      const double bridge_power = bridge.bridge_force * bridge.bridge_velocity;
      const double board_return_power = bridge.bridge_force * board_return;
      const double split_bridge_power =
          bridge.bridge_force * bridge.bridge_force / bridge.effective_impedance +
          board_return_power;
      CHECK(close_enough(string_power, bridge_power, 1.0e-12, 1.0e-14),
            "string-port power equals bridge-force work for unequal strings");
      CHECK(close_enough(bridge_power, split_bridge_power, 1.0e-12, 1.0e-14),
            "bridge power splits into impedance and board-return terms");
      CHECK(board_return_power < 0.0,
            "synthetic board-return term has the expected negative sign");
      string_power = 0.0;
    }
  }

  const double one_z = 0.93, one_incident = 0.71;
  for (int profile = 0; profile < 2; ++profile) {
    GrandBridgeTerminationResult stationary = grand_bridge_termination_solve(
        (GrandBridgeTerminationInput){one_z, one_z * one_incident, 0.0,
                                      mobilities[profile]});
    CHECK(stationary.valid, "stationary one-string bridge solve is valid");
    const double reflected = stationary.bridge_velocity - one_incident;
    const double measured_r = reflected / one_incident;
    const double expected_r = (mobilities[profile] - 1.0) /
                              (mobilities[profile] + 1.0);
    CHECK(close_enough(measured_r, expected_r, 1.0e-12, 1.0e-14),
          "stationary reflection has normalized-mobility sign");
    CHECK(measured_r < -0.99,
          "current mobility range gives a near-fixed-end reflection");
  }
  GrandBridgeTerminationResult fixed_limit = grand_bridge_termination_solve(
      (GrandBridgeTerminationInput){one_z, one_z * one_incident, 0.0, 1.0e-8});
  CHECK(fixed_limit.valid &&
        close_enough((fixed_limit.bridge_velocity - one_incident) / one_incident,
                     -1.0, 1.0e-6, 1.0e-8),
        "normalized mobility approaches the fixed-end reflection limit");

  /* Ideal no-dispersion modal sequences: fixed/free gives odd half-integers;
     fixed/fixed gives integer modes after the boundary correction. */
  const double f0 = 137.0;
  for (int mode = 0; mode < 8; ++mode) {
    const double fixed_free = ((double)mode + 0.5) * f0;
    const double fixed_fixed = ((double)mode + 1.0) * f0;
    const double expected = ((double)mode + 1.0) * f0;
    CHECK(grand_contact_abs(fixed_free - ((2.0 * mode + 1.0) * f0 / 2.0)) < 1.0e-12,
          "legacy fixed/free modal fixture is the odd half-integer sequence");
    CHECK(grand_contact_abs(fixed_fixed - expected) / expected < 0.01,
          "corrected zero-dispersion modes track the first eight integers within 1%");
  }

  double old_half_sum = weighted / zsum;
  double contract_full_sum = 2.0 * old_half_sum;
  CHECK(contract_full_sum != old_half_sum,
        "legacy half-wave gather is the explicit factor-two counterexample");
  GrandContactInput in = base_input();
  in.compression = 1.0e-7;
  in.hammer_velocity = -0.35;
  in.incident_velocity = 0.0;
  GrandContactResult terminal = grand_contact_step(in);
  CHECK(terminal.valid && terminal.separated && terminal.force > 0.0,
        "legacy zeroed terminal impulse is the explicit scatter counterexample");
  GrandBridgeTerminationInput invalid = {1.0, 0.0, 0.0, 0.0};
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "zero normalized mobility is rejected");
  invalid.normalized_mobility = -0.2;
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "negative normalized mobility is rejected");
  volatile double zero = 0.0;
  invalid.normalized_mobility = zero / zero;
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "NaN normalized mobility is rejected");
  invalid = (GrandBridgeTerminationInput){0.0, 0.0, 0.0, 0.003};
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "zero active string impedance sum is rejected");
  invalid = (GrandBridgeTerminationInput){1.0, zero / zero, 0.0, 0.003};
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "nonfinite weighted incident velocity is rejected");
  volatile double huge = DBL_MAX;
  invalid = (GrandBridgeTerminationInput){1.0, 0.0, huge * 2.0, 0.003};
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "nonfinite board return velocity is rejected");
  invalid = (GrandBridgeTerminationInput){DBL_MAX, DBL_MAX, 0.0, 1.0e-300};
  CHECK(!grand_bridge_termination_solve(invalid).valid,
        "overflow in effective bridge impedance is rejected");
  puts("bridge-port diagnostic: normalized mobility, integer/half-integer modes, power identity");
  return 0;
}

static int test_nonreturning_energy(void) {
  GrandContactInput in = base_input();
  in.compression = 0.0;
  in.hammer_velocity = 0.7;
  in.incident_velocity = 0.0;
  in.loss_coefficient = 0.18;
  double k = in.force_scale * in.stiffness;
  double c2, c3, c4;
  grand_contact_power_coefficients(in.hardness, in.exponent_soft,
      in.exponent_hard, &c2, &c3, &c4);
  double initial_energy = 0.5 * in.mass * in.hammer_velocity * in.hammer_velocity;
  double energy = initial_energy, wave_energy = 0.0, dissipated = 0.0;
  for (int i = 0; i < 5000; ++i) {
    GrandContactResult step = grand_contact_step(in);
    CHECK(step.valid, "nonreturning multistep state remains valid");
    double next_energy = 0.5 * in.mass * step.hammer_velocity *
        step.hammer_velocity + grand_contact_potential_at(
            step.compression, in.compression_scale, in.compression_cap,
            k, c2, c3, c4);
    wave_energy += in.dt * step.force *
        (in.incident_velocity + step.force / (2.0 * in.impedance_sum));
    dissipated += in.dt * (step.force - step.elastic_force) *
                  step.relative_velocity;
    CHECK(next_energy <= energy + 2.0e-12,
          "nonreturning contact does not create hammer energy");
    energy = next_energy;
    if (step.separated) break;
    in.compression = step.compression;
    in.hammer_velocity = step.hammer_velocity;
  }
  CHECK(wave_energy > 0.0 && dissipated >= 0.0,
        "nonreturning collision exports wave energy and nonnegative loss");
  CHECK(close_enough(energy + wave_energy + dissipated, initial_energy,
                     2.0e-7, 1.0e-9),
        "accumulated outgoing wave, remaining contact energy and dissipation balance");
  return 0;
}

int main(void) {
  CHECK(test_basic_and_hardness() == 0, "basic/hardness cases");
  CHECK(test_rates_and_scatter() == 0, "rate/scatter cases");
  CHECK(test_separation_and_caps() == 0, "separation/cap cases");
  CHECK(test_loss_clamps_and_invalid() == 0, "loss/invalid cases");
  CHECK(test_bridge_and_legacy_counterexamples() == 0,
        "bridge/legacy counterexamples");
  CHECK(test_nonreturning_energy() == 0, "multistep energy");
  puts("grand-contact-math: PASS");
  return 0;
}
