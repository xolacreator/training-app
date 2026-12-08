// -- FIT DECODER ------------------------------------------------------------------------------
// Garmin's original activity file is a FIT file (the published Garmin FIT protocol), delivered by
// the Personal API inside a ZIP. This reads the messages the session review needs - the session
// summary (one per leg in a multisport file), the laps, the per-second records and the strength
// sets - and nothing else. Field numbers and
// scales follow the FIT profile; anything unknown is skipped by its declared size, so a newer
// watch with more fields still decodes.

const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z, the FIT time origin, in Unix seconds

// base type -> [size, invalid value]
const BASE = {
  0x00: [1, 0xff], 0x01: [1, 0x7f], 0x02: [1, 0xff], 0x83: [2, 0x7fff], 0x84: [2, 0xffff],
  0x85: [4, 0x7fffffff], 0x86: [4, 0xffffffff], 0x07: [1, null], 0x88: [4, null], 0x89: [8, null],
  0x0a: [1, 0x00], 0x8b: [2, 0x0000], 0x8c: [4, 0x00000000], 0x0d: [1, 0xff],
  0x8e: [8, null], 0x8f: [8, null], 0x90: [8, null],
};

// message -> field number -> [name, scale, offset]
const PROFILE = {
  18: { // session
    253: ['timestamp', 1, 0], 2: ['start_time', 1, 0], 5: ['sport', 1, 0], 6: ['sub_sport', 1, 0],
    7: ['elapsed_s', 1000, 0], 8: ['timer_s', 1000, 0], 9: ['distance_m', 100, 0], 11: ['calories', 1, 0],
    14: ['avg_speed', 1000, 0], 15: ['max_speed', 1000, 0], 16: ['avg_hr', 1, 0], 17: ['max_hr', 1, 0],
    18: ['avg_cadence', 1, 0], 20: ['avg_power', 1, 0], 22: ['ascent_m', 1, 0], 23: ['descent_m', 1, 0],
    24: ['te_aerobic', 10, 0], 26: ['num_laps', 1, 0], 124: ['enh_avg_speed', 1000, 0],
    125: ['enh_max_speed', 1000, 0], 137: ['te_anaerobic', 10, 0],
  },
  19: { // lap
    253: ['timestamp', 1, 0], 2: ['start_time', 1, 0], 7: ['elapsed_s', 1000, 0], 8: ['timer_s', 1000, 0],
    9: ['distance_m', 100, 0], 13: ['avg_speed', 1000, 0], 14: ['max_speed', 1000, 0], 15: ['avg_hr', 1, 0],
    16: ['max_hr', 1, 0], 17: ['avg_cadence', 1, 0], 19: ['avg_power', 1, 0], 21: ['ascent_m', 1, 0],
    23: ['intensity', 1, 0], 24: ['lap_trigger', 1, 0], 71: ['wkt_step_index', 1, 0],
    110: ['enh_avg_speed', 1000, 0], 111: ['enh_max_speed', 1000, 0],
  },
  20: { // record
    253: ['timestamp', 1, 0], 2: ['altitude', 5, 500], 3: ['hr', 1, 0], 4: ['cadence', 1, 0],
    5: ['distance_m', 100, 0], 6: ['speed', 1000, 0], 7: ['power', 1, 0],
    73: ['enh_speed', 1000, 0], 78: ['enh_altitude', 5, 500],
  },
  225: { // set, the reps and load a watch counts in a strength activity; its timestamp is field 254
    254: ['timestamp', 1, 0], 0: ['duration_s', 1000, 0], 3: ['reps', 1, 0], 4: ['weight_kg', 16, 0],
    5: ['set_type', 1, 0], 6: ['start_time', 1, 0], 7: ['category', 1, 0], 8: ['subtype', 1, 0],
  },
};

// exercise_category, as the FIT profile numbers it
const EXERCISE = ['bench_press', 'calf_raise', 'cardio', 'carry', 'chop', 'core', 'crunch', 'curl', 'deadlift', 'flye',
  'hip_raise', 'hip_stability', 'hip_swing', 'hyperextension', 'lateral_raise', 'leg_curl', 'leg_raise', 'lunge',
  'olympic_lift', 'plank', 'plyo', 'pull_up', 'push_up', 'row', 'shoulder_press', 'shoulder_stability', 'shrug',
  'sit_up', 'squat', 'total_body', 'triceps_extension', 'warm_up', 'run'];

// The exact exercise within a category (FIT set field 8, category_subtype), for the categories a
// strength block or a HYROX station can land in: barbell_back_squat, trap_bar_deadlift,
// dumbbell_bulgarian_split_squat. Names as the FIT profile spells them, snake case, index = value.
// From Garmin's FIT SDK profile (21.171), used under the FIT Protocol License.
const EXERCISE_NAME = {
  bench_press: 'alternating_dumbbell_chest_press_on_swiss_ball|barbell_bench_press|barbell_board_bench_press|barbell_floor_press|close_grip_barbell_bench_press|decline_dumbbell_bench_press|dumbbell_bench_press|dumbbell_floor_press|incline_barbell_bench_press|incline_dumbbell_bench_press|incline_smith_machine_bench_press|isometric_barbell_bench_press|kettlebell_chest_press|neutral_grip_dumbbell_bench_press|neutral_grip_dumbbell_incline_bench_press|one_arm_floor_press|weighted_one_arm_floor_press|partial_lockout|reverse_grip_barbell_bench_press|reverse_grip_incline_bench_press|single_arm_cable_chest_press|single_arm_dumbbell_bench_press|smith_machine_bench_press|swiss_ball_dumbbell_chest_press|triple_stop_barbell_bench_press|wide_grip_barbell_bench_press|alternating_dumbbell_chest_press',
  carry: 'bar_holds|farmers_walk|farmers_walk_on_toes|hex_dumbbell_hold|overhead_carry|dumbbell_waiter_carry|farmers_carry_walk_lunge|farmers_carry|farmers_carry_on_toes',
  deadlift: 'barbell_deadlift|barbell_straight_leg_deadlift|dumbbell_deadlift|dumbbell_single_leg_deadlift_to_row|dumbbell_straight_leg_deadlift|kettlebell_floor_to_shelf|one_arm_one_leg_deadlift|rack_pull|rotational_dumbbell_straight_leg_deadlift|single_arm_deadlift|single_leg_barbell_deadlift|single_leg_barbell_straight_leg_deadlift|single_leg_deadlift_with_barbell|single_leg_rdl_circuit|single_leg_romanian_deadlift_with_dumbbell|sumo_deadlift|sumo_deadlift_high_pull|trap_bar_deadlift|wide_grip_barbell_deadlift||kettlebell_deadlift|kettlebell_sumo_deadlift||romanian_deadlift|single_leg_romanian_deadlift_circuit|straight_leg_deadlift',
  lunge: 'overhead_lunge|lunge_matrix|weighted_lunge_matrix|alternating_barbell_forward_lunge|alternating_dumbbell_lunge_with_reach|back_foot_elevated_dumbbell_split_squat|barbell_box_lunge|barbell_bulgarian_split_squat|barbell_crossover_lunge|barbell_front_split_squat|barbell_lunge|barbell_reverse_lunge|barbell_side_lunge|barbell_split_squat|core_control_rear_lunge|diagonal_lunge|drop_lunge|dumbbell_box_lunge|dumbbell_bulgarian_split_squat|dumbbell_crossover_lunge|dumbbell_diagonal_lunge|dumbbell_lunge|dumbbell_lunge_and_rotation|dumbbell_overhead_bulgarian_split_squat|dumbbell_reverse_lunge_to_high_knee_and_press|dumbbell_side_lunge|elevated_front_foot_barbell_split_squat|front_foot_elevated_dumbbell_split_squat|gunslinger_lunge|lawnmower_lunge|low_lunge_with_isometric_adduction|low_side_to_side_lunge|lunge|weighted_lunge|lunge_with_arm_reach|lunge_with_diagonal_reach|lunge_with_side_bend|offset_dumbbell_lunge|offset_dumbbell_reverse_lunge|overhead_bulgarian_split_squat|overhead_dumbbell_reverse_lunge|overhead_dumbbell_split_squat|overhead_lunge_with_rotation|reverse_barbell_box_lunge|reverse_box_lunge|reverse_dumbbell_box_lunge|reverse_dumbbell_crossover_lunge|reverse_dumbbell_diagonal_lunge|reverse_lunge_with_reach_back|weighted_reverse_lunge_with_reach_back|reverse_lunge_with_twist_and_overhead_reach|weighted_reverse_lunge_with_twist_and_overhead_reach|reverse_sliding_box_lunge|weighted_reverse_sliding_box_lunge|reverse_sliding_lunge|weighted_reverse_sliding_lunge|runners_lunge_to_balance|weighted_runners_lunge_to_balance|shifting_side_lunge|side_and_crossover_lunge|weighted_side_and_crossover_lunge|side_lunge|weighted_side_lunge|side_lunge_and_press|side_lunge_jump_off|side_lunge_sweep|weighted_side_lunge_sweep|side_lunge_to_crossover_tap|weighted_side_lunge_to_crossover_tap|side_to_side_lunge_chops|weighted_side_to_side_lunge_chops|siff_jump_lunge|weighted_siff_jump_lunge|single_arm_reverse_lunge_and_press|sliding_lateral_lunge|weighted_sliding_lateral_lunge|walking_barbell_lunge|walking_dumbbell_lunge|walking_lunge|weighted_walking_lunge|wide_grip_overhead_barbell_split_squat|alternating_dumbbell_lunge|dumbbell_reverse_lunge|overhead_dumbbell_lunge|scissor_power_switch|dumbbell_overhead_walking_lunge|curtsy_lunge|weighted_curtsy_lunge|weighted_shifting_side_lunge|weighted_side_lunge_and_press|weighted_side_lunge_jump_off',
  olympic_lift: 'barbell_hang_power_clean|barbell_hang_squat_clean|barbell_power_clean|barbell_power_snatch|barbell_squat_clean|clean_and_jerk|barbell_hang_power_snatch|barbell_hang_pull|barbell_high_pull|barbell_snatch|barbell_split_jerk|clean|dumbbell_clean|dumbbell_hang_pull|one_hand_dumbbell_split_snatch|push_jerk|single_arm_dumbbell_snatch|single_arm_hang_snatch|single_arm_kettlebell_snatch|split_jerk|squat_clean_and_jerk|dumbbell_hang_snatch|dumbbell_power_clean_and_jerk|dumbbell_power_clean_and_push_press|dumbbell_power_clean_and_strict_press|dumbbell_snatch|medicine_ball_clean|clean_and_press|snatch',
  plyo: 'alternating_jump_lunge|weighted_alternating_jump_lunge|barbell_jump_squat|body_weight_jump_squat|weighted_jump_squat|cross_knee_strike|weighted_cross_knee_strike|depth_jump|weighted_depth_jump|dumbbell_jump_squat|dumbbell_split_jump|front_knee_strike|weighted_front_knee_strike|high_box_jump|weighted_high_box_jump|isometric_explosive_body_weight_jump_squat|weighted_isometric_explosive_jump_squat|lateral_leap_and_hop|weighted_lateral_leap_and_hop|lateral_plyo_squats|weighted_lateral_plyo_squats|lateral_slide|weighted_lateral_slide|medicine_ball_overhead_throws|medicine_ball_side_throw|medicine_ball_slam|side_to_side_medicine_ball_throws|side_to_side_shuffle_jump|weighted_side_to_side_shuffle_jump|squat_jump_onto_box|weighted_squat_jump_onto_box|squat_jumps_in_and_out|weighted_squat_jumps_in_and_out|box_jump|box_jump_overs|box_jump_overs_over_the_box|star_jump_squats|jump_squat',
  pull_up: 'banded_pull_ups|30_degree_lat_pulldown|band_assisted_chin_up|close_grip_chin_up|weighted_close_grip_chin_up|close_grip_lat_pulldown|crossover_chin_up|weighted_crossover_chin_up|ez_bar_pullover|hanging_hurdle|weighted_hanging_hurdle|kneeling_lat_pulldown|kneeling_underhand_grip_lat_pulldown|lat_pulldown|mixed_grip_chin_up|weighted_mixed_grip_chin_up|mixed_grip_pull_up|weighted_mixed_grip_pull_up|reverse_grip_pulldown|standing_cable_pullover|straight_arm_pulldown|swiss_ball_ez_bar_pullover|towel_pull_up|weighted_towel_pull_up|weighted_pull_up|wide_grip_lat_pulldown|wide_grip_pull_up|weighted_wide_grip_pull_up|burpee_pull_up|weighted_burpee_pull_up|jumping_pull_ups|weighted_jumping_pull_ups|kipping_pull_up|weighted_kipping_pull_up|l_pull_up|weighted_lpull_up|suspended_chin_up|weighted_suspended_chin_up|pull_up|chin_up|neutral_grip_chin_up|weighted_chin_up|band_assisted_pull_up|neutral_grip_pull_up|weighted_neutral_grip_chin_up|weighted_neutral_grip_pull_up',
  push_up: 'chest_press_with_band|alternating_staggered_push_up|weighted_alternating_staggered_push_up|alternating_hands_medicine_ball_push_up|weighted_alternating_hands_medicine_ball_push_up|bosu_ball_push_up|weighted_bosu_ball_push_up|clapping_push_up|weighted_clapping_push_up|close_grip_medicine_ball_push_up|weighted_close_grip_medicine_ball_push_up|close_hands_push_up|weighted_close_hands_push_up|decline_push_up|weighted_decline_push_up|diamond_push_up|weighted_diamond_push_up|explosive_crossover_push_up|weighted_explosive_crossover_push_up|explosive_push_up|weighted_explosive_push_up|feet_elevated_side_to_side_push_up|weighted_feet_elevated_side_to_side_push_up|hand_release_push_up|weighted_hand_release_push_up|handstand_push_up|weighted_handstand_push_up|incline_push_up|weighted_incline_push_up|isometric_explosive_push_up|weighted_isometric_explosive_push_up|judo_push_up|weighted_judo_push_up|kneeling_push_up|weighted_kneeling_push_up|medicine_ball_chest_pass|medicine_ball_push_up|weighted_medicine_ball_push_up|one_arm_push_up|weighted_one_arm_push_up|weighted_push_up|push_up_and_row|weighted_push_up_and_row|push_up_plus|weighted_push_up_plus|push_up_with_feet_on_swiss_ball|weighted_push_up_with_feet_on_swiss_ball|push_up_with_one_hand_on_medicine_ball|weighted_push_up_with_one_hand_on_medicine_ball|shoulder_push_up|weighted_shoulder_push_up|single_arm_medicine_ball_push_up|weighted_single_arm_medicine_ball_push_up|spiderman_push_up|weighted_spiderman_push_up|stacked_feet_push_up|weighted_stacked_feet_push_up|staggered_hands_push_up|weighted_staggered_hands_push_up|suspended_push_up|weighted_suspended_push_up|swiss_ball_push_up|weighted_swiss_ball_push_up|swiss_ball_push_up_plus|weighted_swiss_ball_push_up_plus|t_push_up|weighted_tpush_up|triple_stop_push_up|weighted_triple_stop_push_up|wide_hands_push_up|weighted_wide_hands_push_up|parallette_handstand_push_up|weighted_parallette_handstand_push_up|ring_handstand_push_up|weighted_ring_handstand_push_up|ring_push_up|weighted_ring_push_up|push_up|pilates_pushup|dynamic_push_up|kipping_handstand_push_up|shoulder_tapping_push_up|biceps_push_up|hindu_push_up|pike_push_up|wide_grip_push_up|weighted_biceps_push_up|weighted_hindu_push_up|weighted_pike_push_up|kipping_parallette_handstand_push_up|wall_push_up',
  row: 'barbell_straight_leg_deadlift_to_row|cable_row_standing|dumbbell_row|elevated_feet_inverted_row|weighted_elevated_feet_inverted_row|face_pull|face_pull_with_external_rotation|inverted_row_with_feet_on_swiss_ball|weighted_inverted_row_with_feet_on_swiss_ball|kettlebell_row|modified_inverted_row|weighted_modified_inverted_row|neutral_grip_alternating_dumbbell_row|one_arm_bent_over_row|one_legged_dumbbell_row|renegade_row|reverse_grip_barbell_row|rope_handle_cable_row|seated_cable_row|seated_dumbbell_row|single_arm_cable_row|single_arm_cable_row_and_rotation|single_arm_inverted_row|weighted_single_arm_inverted_row|single_arm_neutral_grip_dumbbell_row|single_arm_neutral_grip_dumbbell_row_and_rotation|suspended_inverted_row|weighted_suspended_inverted_row|t_bar_row|towel_grip_inverted_row|weighted_towel_grip_inverted_row|underhand_grip_cable_row|v_grip_cable_row|wide_grip_seated_cable_row|alternating_dumbbell_row|inverted_row|row|weighted_row|indoor_row|banded_face_pulls|chest_supported_dumbbell_row|decline_ring_row|elevated_ring_row|rdl_bent_over_row_with_barbell_dumbbell|ring_row|barbell_row|bent_over_row_with_barbell|bent_over_row_with_dumbell|seated_underhand_grip_cable_row|trx_inverted_row|weighted_inverted_row|weighted_trx_inverted_row|dumbbell_row_wheelchair',
  shoulder_press: 'alternating_dumbbell_shoulder_press|arnold_press|barbell_front_squat_to_push_press|barbell_push_press|barbell_shoulder_press|dead_curl_press|dumbbell_alternating_shoulder_press_and_twist|dumbbell_hammer_curl_to_lunge_to_press|dumbbell_push_press|floor_inverted_shoulder_press|weighted_floor_inverted_shoulder_press|inverted_shoulder_press|weighted_inverted_shoulder_press|one_arm_push_press|overhead_barbell_press|overhead_dumbbell_press|seated_barbell_shoulder_press|seated_dumbbell_shoulder_press|single_arm_dumbbell_shoulder_press|single_arm_step_up_and_press|smith_machine_overhead_press|split_stance_hammer_curl_to_press|swiss_ball_dumbbell_shoulder_press|weight_plate_front_raise|dumbbell_shoulder_press|military_press||strict_press|dumbbell_front_raise|dumbbell_curl_to_overhead_press_wheelchair|arnold_press_wheelchair|overhead_dumbbell_press_wheelchair',
  squat: 'leg_press|back_squat_with_body_bar|back_squats|weighted_back_squats|balancing_squat|weighted_balancing_squat|barbell_back_squat|barbell_box_squat|barbell_front_squat|barbell_hack_squat|barbell_hang_squat_snatch|barbell_lateral_step_up|barbell_quarter_squat|barbell_siff_squat|barbell_squat_snatch|barbell_squat_with_heels_raised|barbell_stepover|barbell_step_up|bench_squat_with_rotational_chop|weighted_bench_squat_with_rotational_chop|body_weight_wall_squat|weighted_wall_squat|box_step_squat|weighted_box_step_squat|braced_squat|crossed_arm_barbell_front_squat|crossover_dumbbell_step_up|dumbbell_front_squat|dumbbell_split_squat|dumbbell_squat|dumbbell_squat_clean|dumbbell_stepover|dumbbell_step_up|elevated_single_leg_squat|weighted_elevated_single_leg_squat|figure_four_squats|weighted_figure_four_squats|goblet_squat|kettlebell_squat|kettlebell_swing_overhead|kettlebell_swing_with_flip_to_squat|lateral_dumbbell_step_up|one_legged_squat|overhead_dumbbell_squat|overhead_squat|partial_single_leg_squat|weighted_partial_single_leg_squat|pistol_squat|weighted_pistol_squat|plie_slides|weighted_plie_slides|plie_squat|weighted_plie_squat|prisoner_squat|weighted_prisoner_squat|single_leg_bench_get_up|weighted_single_leg_bench_get_up|single_leg_bench_squat|weighted_single_leg_bench_squat|single_leg_squat_on_swiss_ball|weighted_single_leg_squat_on_swiss_ball|squat|weighted_squat|squats_with_band|staggered_squat|weighted_staggered_squat|step_up|weighted_step_up|suitcase_squats|sumo_squat|sumo_squat_slide_in|weighted_sumo_squat_slide_in|sumo_squat_to_high_pull|sumo_squat_to_stand|weighted_sumo_squat_to_stand|sumo_squat_with_rotation|weighted_sumo_squat_with_rotation|swiss_ball_body_weight_wall_squat|weighted_swiss_ball_wall_squat|thrusters|uneven_squat|weighted_uneven_squat|waist_slimming_squat|wall_ball|wide_stance_barbell_squat|wide_stance_goblet_squat|zercher_squat|kbs_overhead|squat_and_side_kick|squat_jumps_in_nout|pilates_plie_squats_parallel_turned_out_flat_and_heels|releve_straight_leg_and_knee_bent_with_one_leg_variation|alternating_box_dumbbell_step_ups|dumbbell_overhead_squat_single_arm|dumbbell_squat_snatch|medicine_ball_squat||wall_ball_squat_and_press|squat_american_swing||air_squat|dumbbell_thrusters|overhead_barbell_squat',
  total_body: 'burpee|weighted_burpee|burpee_box_jump|weighted_burpee_box_jump|high_pull_burpee|man_makers|one_arm_burpee|squat_thrusts|weighted_squat_thrusts|squat_plank_push_up|weighted_squat_plank_push_up|standing_trotation_balance|weighted_standing_trotation_balance|barbell_burpee||burpee_box_jump_over_yes_literally_jumping_over_the_box|burpee_box_jump_step_up_over|lateral_barbell_burpee|total_body_burpee_over_bar|burpee_box_jump_over|burpee_wheelchair',
  hip_raise: 'barbell_hip_thrust_on_floor|barbell_hip_thrust_with_bench|bent_knee_swiss_ball_reverse_hip_raise|weighted_bent_knee_swiss_ball_reverse_hip_raise|bridge_with_leg_extension|weighted_bridge_with_leg_extension|clam_bridge|front_kick_tabletop|weighted_front_kick_tabletop|hip_extension_and_cross|weighted_hip_extension_and_cross|hip_raise|weighted_hip_raise|hip_raise_with_feet_on_swiss_ball|weighted_hip_raise_with_feet_on_swiss_ball|hip_raise_with_head_on_bosu_ball|weighted_hip_raise_with_head_on_bosu_ball|hip_raise_with_head_on_swiss_ball|weighted_hip_raise_with_head_on_swiss_ball|hip_raise_with_knee_squeeze|weighted_hip_raise_with_knee_squeeze|incline_rear_leg_extension|weighted_incline_rear_leg_extension|kettlebell_swing|marching_hip_raise|weighted_marching_hip_raise|marching_hip_raise_with_feet_on_aswiss_ball|weighted_marching_hip_raise_with_feet_on_aswiss_ball|reverse_hip_raise|weighted_reverse_hip_raise|single_leg_hip_raise|weighted_single_leg_hip_raise|single_leg_hip_raise_with_foot_on_bench|weighted_single_leg_hip_raise_with_foot_on_bench|single_leg_hip_raise_with_foot_on_bosu_ball|weighted_single_leg_hip_raise_with_foot_on_bosu_ball|single_leg_hip_raise_with_foot_on_foam_roller|weighted_single_leg_hip_raise_with_foot_on_foam_roller|single_leg_hip_raise_with_foot_on_medicine_ball|weighted_single_leg_hip_raise_with_foot_on_medicine_ball|single_leg_hip_raise_with_head_on_bosu_ball|weighted_single_leg_hip_raise_with_head_on_bosu_ball|weighted_clam_bridge|single_leg_swiss_ball_hip_raise_and_leg_curl|clams|inner_thigh_circles|inner_thigh_side_lift|leg_circles|leg_lift|leg_lift_in_external_rotation',
};
function exerciseName(cat, sub) {
  if (cat == null || sub == null) return null;
  const t = EXERCISE_NAME[EXERCISE[cat]];
  if (!t) return null;
  const n = t.split('|')[sub];
  return n || null;
}

const INTENSITY = ['active', 'rest', 'warmup', 'cooldown', 'recovery', 'interval', 'other'];
const SPORT = { 0: 'generic', 1: 'running', 2: 'cycling', 3: 'transition', 4: 'fitness_equipment', 5: 'swimming', 10: 'training', 11: 'walking', 15: 'rowing', 17: 'hiking' };

function readNum(view, pos, type, little) {
  switch (type) {
    case 0x00: case 0x02: case 0x0a: case 0x0d: return view.getUint8(pos);
    case 0x01: return view.getInt8(pos);
    case 0x83: return view.getInt16(pos, little);
    case 0x84: case 0x8b: return view.getUint16(pos, little);
    case 0x85: return view.getInt32(pos, little);
    case 0x86: case 0x8c: return view.getUint32(pos, little);
    case 0x88: return view.getFloat32(pos, little);
    case 0x89: return view.getFloat64(pos, little);
    default: return null;
  }
}

export function decodeFit(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = bytes[0];
  if (headerSize < 12 || String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== '.FIT') throw new Error('not_fit');
  const dataSize = view.getUint32(4, true);
  const end = Math.min(bytes.length, headerSize + dataSize);
  const defs = {};
  const out = { session: null, sessions: [], laps: [], records: [], sets: [] };
  let pos = headerSize, lastTs = 0;

  while (pos < end) {
    const h = bytes[pos++];
    if (h & 0x80) {                                   // compressed timestamp header
      const local = (h >> 5) & 0x03, offset = h & 0x1f;
      let ts = (lastTs & ~0x1f) + offset;
      if (offset < (lastTs & 0x1f)) ts += 0x20;
      lastTs = ts;
      pos = readData(defs[local], ts);
      continue;
    }
    const local = h & 0x0f;
    if (h & 0x40) {                                   // definition message
      const hasDev = !!(h & 0x20);
      pos++;                                          // reserved
      const little = bytes[pos++] === 0;
      const global = little ? view.getUint16(pos, true) : view.getUint16(pos, false); pos += 2;
      const n = bytes[pos++];
      const fields = [];
      for (let i = 0; i < n; i++) { fields.push({ num: bytes[pos], size: bytes[pos + 1], type: bytes[pos + 2] }); pos += 3; }
      let devSize = 0;
      if (hasDev) { const dn = bytes[pos++]; for (let i = 0; i < dn; i++) { devSize += bytes[pos + 1]; pos += 3; } }
      defs[local] = { global, little, fields, devSize };
    } else {
      pos = readData(defs[local], null);
    }
  }
  return out;

  function readData(def, compressedTs) {
    if (!def) throw new Error('fit_undefined_message');
    const prof = PROFILE[def.global];
    const msg = prof ? {} : null;
    for (const f of def.fields) {
      if (prof && prof[f.num]) {
        const base = BASE[f.type] || BASE[f.type & 0x1f] || [f.size, null];
        const v = f.type === 0x07 ? null : readNum(view, pos, f.type, def.little);
        if (v != null && v !== base[1] && !(typeof v === 'number' && isNaN(v))) {
          const [name, scale, off] = prof[f.num];
          msg[name] = v / scale - off;
        }
      }
      if (f.num === 253 && def.global !== undefined) {
        const t = readNum(view, pos, 0x86, def.little);
        if (t != null && t !== 0xffffffff) lastTs = t;
      }
      pos += f.size;
    }
    pos += def.devSize;
    if (msg) {
      if (compressedTs != null && msg.timestamp == null) msg.timestamp = compressedTs;
      if (def.global === 18) { out.session = msg; out.sessions.push(msg); }
      else if (def.global === 19) out.laps.push(msg);
      else if (def.global === 20) out.records.push(msg);
      else if (def.global === 225) out.sets.push(msg);
    }
    return pos;
  }
}

export function fitTime(t) { return t == null ? null : new Date((t + FIT_EPOCH) * 1000).toISOString(); }

// The compact form the app stores: the summary, every lap, and the records thinned to one point
// every `step` seconds - enough for pace and heart-rate curves, small enough for a phone.
export function compactFit(fit, step) {
  step = step || 10;
  /* A multisport file has one session per leg, transitions included: the summary is all of them,
     and each leg is kept, so its sport, distance and time need no read of its own. */
  const ss = fit.sessions && fit.sessions.length ? fit.sessions : (fit.session ? [fit.session] : []);
  const multi = ss.length > 1;
  const s = multi ? gather(ss) : (ss[0] || {});
  const spd = (o) => (o.enh_avg_speed != null ? o.enh_avg_speed : o.avg_speed);
  const r1 = (v, d) => (v == null ? null : Math.round(v * (d || 1)) / (d || 1));
  const laps = fit.laps.map((l) => ({
    start: fitTime(l.start_time), time_s: r1(l.timer_s != null ? l.timer_s : l.elapsed_s, 10),
    elapsed_s: r1(l.elapsed_s, 10), dist_m: r1(l.distance_m), speed: r1(spd(l), 1000),
    max_speed: r1(l.enh_max_speed != null ? l.enh_max_speed : l.max_speed, 1000),
    hr: r1(l.avg_hr), max_hr: r1(l.max_hr), cadence: l.avg_cadence != null ? Math.round(l.avg_cadence * 2) : null,
    power: r1(l.avg_power), ascent_m: r1(l.ascent_m),
    intensity: l.intensity != null ? INTENSITY[l.intensity] || 'other' : null,
    step: l.wkt_step_index != null ? l.wkt_step_index : null,
  }));
  /* Some watches leave a lap or session average out (or write it as invalid) while recording
     every second. Fill those from the records over the same span, so the review is not blank. */
  const recs = fit.records;
  const span = (from, to) => recs.filter((r) => r.timestamp != null && r.timestamp >= from && r.timestamp < to);
  const avg = (xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
  fit.laps.forEach((l, i) => {
    const lap = laps[i];
    if (lap.speed == null && lap.dist_m > 0 && lap.time_s > 0) lap.speed = r1(lap.dist_m / lap.time_s, 1000);
    if (lap.hr == null && l.start_time != null) {
      const hrs = span(l.start_time, l.start_time + (l.elapsed_s || 0) + 1).map((r) => r.hr).filter((h) => h > 0);
      if (hrs.length) { lap.hr = Math.round(avg(hrs)); lap.max_hr = lap.max_hr || Math.max.apply(null, hrs); lap.derived = true; }
    }
  });
  const allHr = recs.map((r) => r.hr).filter((h) => h > 0);
  const legHr = (x) => {
    if (x.start_time == null) return null;
    const hrs = span(x.start_time, x.start_time + (x.elapsed_s || x.timer_s || 0) + 1).map((r) => r.hr).filter((h) => h > 0);
    return hrs.length ? Math.round(avg(hrs)) : null;
  };
  const t0 = fit.records.length ? fit.records[0].timestamp : null;
  const series = [];
  let next = 0;
  for (const r of fit.records) {
    if (r.timestamp == null || t0 == null) continue;
    const t = r.timestamp - t0;
    if (t < next) continue;
    next = t + step;
    const sp = r.enh_speed != null ? r.enh_speed : r.speed;
    const alt = r.enh_altitude != null ? r.enh_altitude : r.altitude;
    series.push([t, r.hr != null ? Math.round(r.hr) : null, sp != null ? Math.round(sp * 1000) / 1000 : null,
                 r.cadence != null ? Math.round(r.cadence * 2) : null, alt != null ? Math.round(alt * 10) / 10 : null,
                 r.distance_m != null ? Math.round(r.distance_m) : null]);
  }
  const sets = fit.sets || [];
  return {
    sport: multi ? 'multisport' : SPORT[s.sport] || (s.sport != null ? 'sport_' + s.sport : null),
    start: fitTime(s.start_time), time_s: r1(s.timer_s != null ? s.timer_s : s.elapsed_s, 10),
    elapsed_s: r1(s.elapsed_s, 10), dist_m: r1(s.distance_m), speed: r1(spd(s), 1000),
    hr: s.avg_hr != null ? r1(s.avg_hr) : (allHr.length ? Math.round(avg(allHr)) : null),
    max_hr: s.max_hr != null ? r1(s.max_hr) : (allHr.length ? Math.max.apply(null, allHr) : null),
    cadence: s.avg_cadence != null ? Math.round(s.avg_cadence * 2) : null,
    ascent_m: r1(s.ascent_m), calories: r1(s.calories),
    te_aerobic: r1(s.te_aerobic, 10), te_anaerobic: r1(s.te_anaerobic, 10),
    laps, series, series_fields: ['t', 'hr', 'speed', 'cadence', 'alt', 'dist_m'], series_step: step,
    // working sets only, as [offset from the first record (s), duration (s), reps, kg, exercise, exact name]
    sets: sets.filter((x) => x.set_type === 1).map((x) => [
      x.start_time != null && t0 != null ? x.start_time - t0 : null, r1(x.duration_s, 10),
      x.reps != null ? x.reps : null, x.weight_kg != null ? r1(x.weight_kg, 10) : null,
      x.category != null ? (EXERCISE[x.category] || 'other') : null, exerciseName(x.category, x.subtype)]),
    rest_s: r1(sets.filter((x) => x.set_type === 0).reduce((a, x) => a + (x.duration_s || 0), 0)),
    ...(multi ? { legs: ss.map((x) => ({
      sport: SPORT[x.sport] || (x.sport != null ? 'sport_' + x.sport : 'other'), sub_sport: x.sub_sport != null ? x.sub_sport : null,
      start: fitTime(x.start_time), time_s: r1(x.timer_s != null ? x.timer_s : x.elapsed_s, 10), dist_m: r1(x.distance_m),
      hr: x.avg_hr != null ? r1(x.avg_hr) : legHr(x) })) } : {}),
  };
}

/* One summary for a multisport file: totals across the legs, heart rate weighted by time. */
function gather(ss) {
  const t = (x) => (x.timer_s != null ? x.timer_s : x.elapsed_s) || 0;
  const sum = (k) => { const v = ss.filter((x) => x[k] != null); return v.length ? v.reduce((a, x) => a + x[k], 0) : null; };
  const max = (k) => { const v = ss.map((x) => x[k]).filter((v) => v != null); return v.length ? Math.max.apply(null, v) : null; };
  const hr = ss.filter((x) => x.avg_hr != null && t(x) > 0), ht = hr.reduce((a, x) => a + t(x), 0);
  const tt = ss.reduce((a, x) => a + t(x), 0), dist = sum('distance_m');
  return { start_time: ss[0].start_time, timer_s: tt, elapsed_s: sum('elapsed_s'), distance_m: dist,
           avg_speed: dist != null && tt > 0 ? dist / tt : null, max_speed: max('max_speed'),
           avg_hr: ht ? hr.reduce((a, x) => a + x.avg_hr * t(x), 0) / ht : null, max_hr: max('max_hr'),
           ascent_m: sum('ascent_m'), calories: sum('calories'), te_aerobic: max('te_aerobic'), te_anaerobic: max('te_anaerobic') };
}

// The Personal API delivers the original file as a ZIP. Read its central directory and inflate
// the first .fit entry (stored or deflated), with the platform's own DecompressionStream.
export async function fitFromZip(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (b[0] === 0x0e || String.fromCharCode(b[8], b[9], b[10], b[11]) === '.FIT') return b;  // already a bare FIT
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip_no_directory');
  let p = v.getUint32(eocd + 16, true);
  const count = v.getUint16(eocd + 10, true);
  for (let k = 0; k < count; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('zip_bad_directory');
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), elen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + elen + clen;
    if (!/\.fit$/i.test(name)) continue;
    const lnlen = v.getUint16(local + 26, true), lelen = v.getUint16(local + 28, true);
    const data = b.subarray(local + 30 + lnlen + lelen, local + 30 + lnlen + lelen + csize);
    if (method === 0) return data;
    if (method !== 8) throw new Error('zip_method_' + method);
    const ds = new DecompressionStream('deflate-raw');
    const out = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(out);
  }
  throw new Error('zip_no_fit');
}
