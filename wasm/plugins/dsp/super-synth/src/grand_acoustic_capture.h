#ifndef SORAOTO_SUPERSYNTH_GRAND_ACOUSTIC_CAPTURE_H
#define SORAOTO_SUPERSYNTH_GRAND_ACOUSTIC_CAPTURE_H

/* Build-local capture storage. This header is included only when
   SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE is enabled; release builds contain none
   of these buffers or functions. All storage is fixed and block bounded. */
#include <stdint.h>

#define GRAND_ACOUSTIC_CAPTURE_HOST_CAPACITY 128u
#define GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY 256u
#define GRAND_ACOUSTIC_CAPTURE_MAX_CHANNELS 3u
#define GRAND_ACOUSTIC_CAPTURE_MAX_CONTACT_LANES 3u

enum {
  GRAND_ACOUSTIC_TAP_FINAL=0,
  GRAND_ACOUSTIC_TAP_TRANSVERSE,
  GRAND_ACOUSTIC_TAP_BRIDGE_FORCE,
  GRAND_ACOUSTIC_TAP_BRIDGE_RADIATED,
  GRAND_ACOUSTIC_TAP_LONGITUDINAL,
  GRAND_ACOUSTIC_TAP_CONTACT_TRANSIENT,
  GRAND_ACOUSTIC_TAP_DRY_MIX,
  GRAND_ACOUSTIC_TAP_HAMMER_FORCE,
  GRAND_ACOUSTIC_TAP_VOICE_PRE_FILTER,
  GRAND_ACOUSTIC_TAP_VOICE_POST_FILTER,
  GRAND_ACOUSTIC_TAP_BOARD_PRE_RADIATION,
  GRAND_ACOUSTIC_TAP_BOARD_POST_RADIATION,
  GRAND_ACOUSTIC_TAP_BOARD_DRIVE_BMT,
  GRAND_ACOUSTIC_TAP_PRE_DECIMATION,
  GRAND_ACOUSTIC_TAP_PRE_GUARD,
  GRAND_ACOUSTIC_TAP_COUNT
};

enum {
  GRAND_ACOUSTIC_CONTACT_SOLVE_PRESENT=1u,
  GRAND_ACOUSTIC_CONTACT_RESULT_VALID=2u,
  GRAND_ACOUSTIC_CONTACT_BRIDGE_VALID=4u
};

enum {
  GRAND_ACOUSTIC_CONTACT_FIELD_SAMPLE_INDEX=0,
  GRAND_ACOUSTIC_CONTACT_FIELD_NOTE_ID,
  GRAND_ACOUSTIC_CONTACT_FIELD_ACTIVE_BEFORE,
  GRAND_ACOUSTIC_CONTACT_FIELD_ACTIVE_AFTER,
  GRAND_ACOUSTIC_CONTACT_FIELD_ACTIVE_LANES,
  GRAND_ACOUSTIC_CONTACT_FIELD_STRING_COUNT,
  GRAND_ACOUSTIC_CONTACT_FIELD_VALID_MASK,
  GRAND_ACOUSTIC_CONTACT_FIELD_GUARD_HITS,
  GRAND_ACOUSTIC_CONTACT_FIELD_FORCE,
  GRAND_ACOUSTIC_CONTACT_FIELD_COMPRESSION_BEFORE,
  GRAND_ACOUSTIC_CONTACT_FIELD_COMPRESSION_AFTER,
  GRAND_ACOUSTIC_CONTACT_FIELD_HAMMER_VELOCITY_BEFORE,
  GRAND_ACOUSTIC_CONTACT_FIELD_HAMMER_VELOCITY_AFTER,
  GRAND_ACOUSTIC_CONTACT_FIELD_INCIDENT_VELOCITY,
  GRAND_ACOUSTIC_CONTACT_FIELD_RELATIVE_VELOCITY,
  GRAND_ACOUSTIC_CONTACT_FIELD_IMPEDANCE_SUM,
  GRAND_ACOUSTIC_CONTACT_FIELD_ELASTIC_FORCE,
  GRAND_ACOUSTIC_CONTACT_FIELD_ENERGY_RESIDUAL,
  GRAND_ACOUSTIC_CONTACT_FIELD_FROZEN_HARDNESS,
  GRAND_ACOUSTIC_CONTACT_FIELD_BRIDGE_VELOCITY,
  GRAND_ACOUSTIC_CONTACT_FIELD_BRIDGE_FORCE,
  GRAND_ACOUSTIC_CONTACT_FIELD_BOARD_RETURN_VELOCITY,
  GRAND_ACOUSTIC_CONTACT_FIELD_LANE_BASE,
  GRAND_ACOUSTIC_CONTACT_FIELD_LANE_STRIDE=9,
  GRAND_ACOUSTIC_CONTACT_FIELD_COUNT=GRAND_ACOUSTIC_CONTACT_FIELD_LANE_BASE+
      GRAND_ACOUSTIC_CAPTURE_MAX_CONTACT_LANES*GRAND_ACOUSTIC_CONTACT_FIELD_LANE_STRIDE
};

/* Lane values are measured runtime values at this same internal sample:
   contact Z, bridge Z, hammer-side incident A/B, contact outgoing A/B,
   bridge-arriving wave and its pre-termination reflection, and the actual
   post-termination return wave. Inactive lanes are zero and excluded by the
   explicit active_lanes mask. */
typedef struct {
  uint64_t sample_index;
  int32_t note_id;
  uint32_t active_before;
  uint32_t active_after;
  uint32_t active_lanes;
  uint32_t string_count;
  uint32_t valid_mask;
  uint32_t guard_hits;
  float force;
  float compression_before;
  float compression_after;
  float hammer_velocity_before;
  float hammer_velocity_after;
  float incident_velocity;
  float relative_velocity;
  float impedance_sum;
  float elastic_force;
  float energy_residual;
  float frozen_hardness;
  float bridge_velocity;
  float bridge_force;
  float board_return_velocity;
  float lane[GRAND_ACOUSTIC_CAPTURE_MAX_CONTACT_LANES][9];
} GrandAcousticContactFrame;

typedef struct {
  uint32_t tap_count[GRAND_ACOUSTIC_TAP_COUNT];
  float taps[GRAND_ACOUSTIC_TAP_COUNT]
            [GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY]
            [GRAND_ACOUSTIC_CAPTURE_MAX_CHANNELS];
  uint32_t contact_count;
  GrandAcousticContactFrame contacts[GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY];
  uint32_t internal_frames;
  uint32_t host_frames;
  uint32_t overflow_count;
  uint32_t nonfinite_count;
  uint32_t duplicate_voice_frames;
  uint32_t oversample_factor;
  uint64_t block_start_sample;
} GrandAcousticCaptureTrace;

static GrandAcousticCaptureTrace g_grand_acoustic_capture_trace;
static uint64_t g_grand_acoustic_next_sample=0;
static uint32_t g_grand_acoustic_internal_slot=0;
static uint32_t g_grand_acoustic_host_slot=0;
static uint32_t g_grand_acoustic_voice_tap_written=0;

static inline int grand_acoustic_float_is_finite(float value){
  return value==value&&value<=3.402823466e+38f&&value>=-3.402823466e+38f;
}

static inline uint32_t grand_acoustic_tap_is_host(uint32_t tap){
  return tap==GRAND_ACOUSTIC_TAP_FINAL||tap==GRAND_ACOUSTIC_TAP_PRE_GUARD;
}

static inline uint32_t grand_acoustic_tap_channels(uint32_t tap){
  if(tap==GRAND_ACOUSTIC_TAP_BOARD_DRIVE_BMT)return 3u;
  if(tap==GRAND_ACOUSTIC_TAP_VOICE_PRE_FILTER||
     tap==GRAND_ACOUSTIC_TAP_VOICE_POST_FILTER||
     tap==GRAND_ACOUSTIC_TAP_BOARD_PRE_RADIATION||
     tap==GRAND_ACOUSTIC_TAP_BOARD_POST_RADIATION||
     tap==GRAND_ACOUSTIC_TAP_PRE_DECIMATION||
     tap==GRAND_ACOUSTIC_TAP_PRE_GUARD||
     tap==GRAND_ACOUSTIC_TAP_FINAL)return 2u;
  return 1u;
}

static inline void grand_acoustic_capture_reset(void){
  g_grand_acoustic_next_sample=0u;
  g_grand_acoustic_internal_slot=0u;
  g_grand_acoustic_host_slot=0u;
  g_grand_acoustic_voice_tap_written=0u;
  g_grand_acoustic_capture_trace.internal_frames=0u;
  g_grand_acoustic_capture_trace.host_frames=0u;
  g_grand_acoustic_capture_trace.contact_count=0u;
  g_grand_acoustic_capture_trace.overflow_count=0u;
  g_grand_acoustic_capture_trace.nonfinite_count=0u;
  g_grand_acoustic_capture_trace.duplicate_voice_frames=0u;
  for(uint32_t tap=0;tap<GRAND_ACOUSTIC_TAP_COUNT;tap++)
    g_grand_acoustic_capture_trace.tap_count[tap]=0u;
}

static inline void grand_acoustic_capture_begin_block(uint32_t oversample){
  g_grand_acoustic_internal_slot=0u;
  g_grand_acoustic_host_slot=0u;
  g_grand_acoustic_voice_tap_written=0u;
  g_grand_acoustic_capture_trace.internal_frames=0u;
  g_grand_acoustic_capture_trace.host_frames=0u;
  g_grand_acoustic_capture_trace.contact_count=0u;
  g_grand_acoustic_capture_trace.overflow_count=0u;
  g_grand_acoustic_capture_trace.nonfinite_count=0u;
  g_grand_acoustic_capture_trace.duplicate_voice_frames=0u;
  g_grand_acoustic_capture_trace.oversample_factor=oversample;
  g_grand_acoustic_capture_trace.block_start_sample=g_grand_acoustic_next_sample;
  for(uint32_t tap=0;tap<GRAND_ACOUSTIC_TAP_COUNT;tap++)
    g_grand_acoustic_capture_trace.tap_count[tap]=0u;
}

static inline void grand_acoustic_capture_set_oversample(uint32_t oversample){
  if(g_grand_acoustic_capture_trace.oversample_factor==0u)
    g_grand_acoustic_capture_trace.oversample_factor=oversample;
  else if(g_grand_acoustic_capture_trace.oversample_factor!=oversample)
    g_grand_acoustic_capture_trace.overflow_count++;
}

static inline void grand_acoustic_capture_begin_internal_frame(void){
  g_grand_acoustic_voice_tap_written=0u;
  if(g_grand_acoustic_internal_slot>=GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY){
    g_grand_acoustic_capture_trace.overflow_count++;
    return;
  }
  for(uint32_t tap=GRAND_ACOUSTIC_TAP_TRANSVERSE;
      tap<GRAND_ACOUSTIC_TAP_PRE_DECIMATION;tap++){
    for(uint32_t ch=0;ch<GRAND_ACOUSTIC_CAPTURE_MAX_CHANNELS;ch++)
      g_grand_acoustic_capture_trace.taps[tap][g_grand_acoustic_internal_slot][ch]=0.0f;
  }
}

static inline void grand_acoustic_capture_set_internal(uint32_t tap,
                                                        const float* values){
  if(tap==GRAND_ACOUSTIC_TAP_FINAL||tap==GRAND_ACOUSTIC_TAP_PRE_GUARD||
     tap>=GRAND_ACOUSTIC_TAP_COUNT||
     g_grand_acoustic_internal_slot>=GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY){
    g_grand_acoustic_capture_trace.overflow_count++;
    return;
  }
  if(tap==GRAND_ACOUSTIC_TAP_VOICE_PRE_FILTER){
    if(g_grand_acoustic_voice_tap_written&1u)g_grand_acoustic_capture_trace.duplicate_voice_frames++;
    g_grand_acoustic_voice_tap_written|=1u;
  }else if(tap==GRAND_ACOUSTIC_TAP_VOICE_POST_FILTER){
    if(g_grand_acoustic_voice_tap_written&2u)g_grand_acoustic_capture_trace.duplicate_voice_frames++;
    g_grand_acoustic_voice_tap_written|=2u;
  }
  const uint32_t channels=grand_acoustic_tap_channels(tap);
  for(uint32_t ch=0;ch<channels;ch++){
    const float value=values[ch];
    g_grand_acoustic_capture_trace.taps[tap][g_grand_acoustic_internal_slot][ch]=value;
    if(!grand_acoustic_float_is_finite(value))g_grand_acoustic_capture_trace.nonfinite_count++;
  }
}

static inline void grand_acoustic_capture_finish_internal_frame(void){
  if(g_grand_acoustic_internal_slot<GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY){
    for(uint32_t tap=GRAND_ACOUSTIC_TAP_TRANSVERSE;
        tap<GRAND_ACOUSTIC_TAP_PRE_GUARD;tap++)
      g_grand_acoustic_capture_trace.tap_count[tap]=g_grand_acoustic_internal_slot+1u;
    g_grand_acoustic_internal_slot++;
    g_grand_acoustic_capture_trace.internal_frames=g_grand_acoustic_internal_slot;
  }
  g_grand_acoustic_next_sample++;
}

static inline void grand_acoustic_capture_set_host(uint32_t tap,
                                                    const float values[2]){
  if(!grand_acoustic_tap_is_host(tap)||
     g_grand_acoustic_host_slot>=GRAND_ACOUSTIC_CAPTURE_HOST_CAPACITY){
    g_grand_acoustic_capture_trace.overflow_count++;
    return;
  }
  for(uint32_t ch=0;ch<2u;ch++){
    const float value=values[ch];
    g_grand_acoustic_capture_trace.taps[tap][g_grand_acoustic_host_slot][ch]=value;
    if(!grand_acoustic_float_is_finite(value))g_grand_acoustic_capture_trace.nonfinite_count++;
  }
  g_grand_acoustic_capture_trace.tap_count[tap]=g_grand_acoustic_host_slot+1u;
}

static inline void grand_acoustic_capture_finish_host_frame(void){
  if(g_grand_acoustic_host_slot<GRAND_ACOUSTIC_CAPTURE_HOST_CAPACITY){
    g_grand_acoustic_host_slot++;
    g_grand_acoustic_capture_trace.host_frames=g_grand_acoustic_host_slot;
  }else g_grand_acoustic_capture_trace.overflow_count++;
}

static inline void grand_acoustic_capture_record_contact(
    const GrandAcousticContactFrame* frame){
  uint32_t index=g_grand_acoustic_capture_trace.contact_count;
  if(index>=GRAND_ACOUSTIC_CAPTURE_INTERNAL_CAPACITY){
    g_grand_acoustic_capture_trace.overflow_count++;
    return;
  }
  g_grand_acoustic_capture_trace.contacts[index]=*frame;
  if(!grand_acoustic_float_is_finite(frame->force)||
     !grand_acoustic_float_is_finite(frame->compression_before)||
     !grand_acoustic_float_is_finite(frame->compression_after)||
     !grand_acoustic_float_is_finite(frame->hammer_velocity_before)||
     !grand_acoustic_float_is_finite(frame->hammer_velocity_after)||
     !grand_acoustic_float_is_finite(frame->incident_velocity)||
     !grand_acoustic_float_is_finite(frame->impedance_sum)||
     !grand_acoustic_float_is_finite(frame->frozen_hardness)||
     !grand_acoustic_float_is_finite(frame->bridge_velocity)||
     !grand_acoustic_float_is_finite(frame->bridge_force)||
     !grand_acoustic_float_is_finite(frame->board_return_velocity))
    g_grand_acoustic_capture_trace.nonfinite_count++;
  if(frame->valid_mask&GRAND_ACOUSTIC_CONTACT_SOLVE_PRESENT){
    if(!grand_acoustic_float_is_finite(frame->relative_velocity))g_grand_acoustic_capture_trace.nonfinite_count++;
    if(!grand_acoustic_float_is_finite(frame->elastic_force))g_grand_acoustic_capture_trace.nonfinite_count++;
    if(!grand_acoustic_float_is_finite(frame->energy_residual))g_grand_acoustic_capture_trace.nonfinite_count++;
  }
  for(uint32_t lane=0;lane<GRAND_ACOUSTIC_CAPTURE_MAX_CONTACT_LANES;lane++)
    for(uint32_t field=0;field<9u;field++)
      if(!grand_acoustic_float_is_finite(frame->lane[lane][field]))g_grand_acoustic_capture_trace.nonfinite_count++;
  g_grand_acoustic_capture_trace.contact_count=index+1u;
}

#endif
