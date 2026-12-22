set(SORAOTO_PLUGIN_EXPORTS
  soraoto_plugin_abi_version
  soraoto_plugin_init
  soraoto_plugin_terminate
  soraoto_alloc
  soraoto_free
  soraoto_plugin_control
  soraoto_plugin_activate
  soraoto_plugin_deactivate
  soraoto_plugin_start_processing
  soraoto_plugin_stop_processing
  soraoto_plugin_process
  soraoto_plugin_reset
  soraoto_plugin_latency_samples
  soraoto_plugin_tail_samples)

function(soraoto_add_wasm_plugin group plugin)
  string(MAKE_C_IDENTIFIER "soraoto_${group}_${plugin}" target)
  set(plugin_dir "${CMAKE_CURRENT_SOURCE_DIR}")
  set(plugin_output_dir "${CMAKE_BINARY_DIR}/plugins/${group}/${plugin}")
  set(generated_dir "${CMAKE_BINARY_DIR}/generated")
  set(descriptor "${generated_dir}/${plugin}_descriptor.cbor")
  set(initial_memory 8388608)

  if(plugin STREQUAL "super-synth")
    set(initial_memory 16777216)
  endif()

  add_executable(${target} src/plugin.c)
  add_dependencies(${target} wasm_plugin_metadata)
  target_include_directories(${target} PRIVATE
    "${CMAKE_BINARY_DIR}"
    "${PROJECT_SOURCE_DIR}/shared")
  target_compile_options(${target} PRIVATE -O3 -nostdlib -fno-builtin)
  target_compile_definitions(${target} PRIVATE
    "PLUGIN_DESCRIPTOR_HEADER=\"${generated_dir}/${plugin}_descriptor.h\"")

  if(plugin STREQUAL "super-synth")
    option(SORAOTO_SUPERSYNTH_SIMD_DIAGNOSTICS
      "Emit local SuperSynth Wasm loop/SLP vectorization remarks" OFF)
    option(SORAOTO_FORCE_SCALAR_GRAND
      "Build a local scalar reference for the SuperSynth concert-grand kernels" OFF)
    if(SORAOTO_FORCE_SCALAR_GRAND)
      set(SORAOTO_ENGINE2_REFERENCE_MODE scalar)
    else()
      set(SORAOTO_ENGINE2_REFERENCE_MODE simd)
    endif()
    file(GENERATE
      OUTPUT "${CMAKE_BINARY_DIR}/super-synth-engine2-reference-mode.txt"
      CONTENT "${SORAOTO_ENGINE2_REFERENCE_MODE}\n")
    if(BUILD_TESTING)
      set(SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS_DEFAULT ON)
    else()
      set(SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS_DEFAULT OFF)
    endif()
    option(SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS
      "Expose SuperSynth guard, voice-count and kernel-benchmark hooks in local diagnostics"
      ${SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS_DEFAULT})
    option(SORAOTO_SUPERSYNTH_GRAND_REVISION5
      "Build the archived revision 5 grand piano so its frozen evidence and diagnostics can be reproduced"
      OFF)
    option(SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE
      "Build the isolated block-drained SuperSynth acoustic trace capture artifact"
      OFF)
    option(SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS
      "Build test-only Stage2M factor attribution controls for SuperSynth"
      OFF)
    option(SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS
      "Build test-only Stage3B string-bundle contact attribution controls for SuperSynth"
      OFF)
    option(SORAOTO_SUPERSYNTH_STAGE3C_DIAGNOSTICS
      "Build test-only Stage3C contact-vs-bridge impedance split controls for SuperSynth"
      OFF)
    option(SORAOTO_SUPERSYNTH_STAGE3D_DIAGNOSTICS
      "Build test-only Stage3D contact transformer controls for SuperSynth"
      OFF)
    option(SORAOTO_SUPERSYNTH_STAGE3E_DIAGNOSTICS
      "Build test-only Stage3E register-local velocity response controls for SuperSynth"
      OFF)
    option(SORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS
      "Build test-only treble hammer-hardness scale controls for SuperSynth"
      OFF)
    target_compile_options(${target} PRIVATE -msimd128 -fvectorize -fslp-vectorize)
    if(SORAOTO_SUPERSYNTH_SIMD_DIAGNOSTICS)
      target_compile_options(${target} PRIVATE
        -Rpass=loop-vectorize
        -Rpass-missed=loop-vectorize
        -Rpass=slp-vectorizer
        -Rpass-missed=slp-vectorizer)
    endif()
    if(SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS)
      if(NOT BUILD_TESTING OR NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
        message(FATAL_ERROR "Physical-identification diagnostics require BUILD_TESTING=ON and SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS=1)
    endif()
    if(SORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS)
      if(NOT BUILD_TESTING OR NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
        message(FATAL_ERROR "Contact-loss diagnostics require BUILD_TESTING=ON and SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON")
      endif()
      if(SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS)
        message(FATAL_ERROR "Contact-loss and physical-identification diagnostics are mutually exclusive")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS=1)
    endif()
    if(SORAOTO_FORCE_SCALAR_GRAND)
      target_compile_definitions(${target} PRIVATE SORAOTO_FORCE_SCALAR_GRAND=1)
      target_compile_options(${target} PRIVATE -fno-vectorize -fno-slp-vectorize)
    endif()
    if(SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=1)
    endif()
    # These diagnostics observe the revision 5 engine, so they imply it.
    if(SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE OR SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS
        OR SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS OR SORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS
        OR SORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS OR SORAOTO_SUPERSYNTH_GRAND_REVISION5)
      set(grand_revision5 ON)
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_GRAND_REVISION5=1)
    else()
      set(grand_revision5 OFF)
    endif()
    if(SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE)
      if(NOT BUILD_TESTING OR NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
        message(FATAL_ERROR "Acoustic capture requires BUILD_TESTING=ON and SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE=1)
    endif()
    if(SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS)
      if(NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
        message(FATAL_ERROR "Stage2M diagnostics require SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS=1)
    endif()
    if(SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS)
      if(NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS OR NOT SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS)
        message(FATAL_ERROR "Stage3B diagnostics require SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON and SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS=ON")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS=1)
    endif()
    if(SORAOTO_SUPERSYNTH_STAGE3C_DIAGNOSTICS)
      if(NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS OR NOT SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS)
        message(FATAL_ERROR "Stage3C diagnostics require SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON and SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS=ON")
      endif()
      if(SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS)
        message(FATAL_ERROR "Stage3B and Stage3C diagnostics are mutually exclusive")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_STAGE3C_DIAGNOSTICS=1)
    endif()
    if(SORAOTO_SUPERSYNTH_STAGE3D_DIAGNOSTICS OR SORAOTO_SUPERSYNTH_STAGE3E_DIAGNOSTICS)
      if(NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS OR NOT SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS)
        message(FATAL_ERROR "Stage3D/Stage3E diagnostics require GUARD_DIAGNOSTICS=ON and STAGE2M_DIAGNOSTICS=ON")
      endif()
      if(SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS OR SORAOTO_SUPERSYNTH_STAGE3C_DIAGNOSTICS OR
         (SORAOTO_SUPERSYNTH_STAGE3D_DIAGNOSTICS AND SORAOTO_SUPERSYNTH_STAGE3E_DIAGNOSTICS))
        message(FATAL_ERROR "Stage3B, Stage3C, Stage3D, and Stage3E diagnostics are mutually exclusive")
      endif()
      if(SORAOTO_SUPERSYNTH_STAGE3D_DIAGNOSTICS)
        target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_STAGE3D_DIAGNOSTICS=1)
      else()
        target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_STAGE3E_DIAGNOSTICS=1)
      endif()
    endif()
    if(SORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS)
      if(NOT SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
        message(FATAL_ERROR "Treble-hardness diagnostics require SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON")
      endif()
      if(SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS OR SORAOTO_SUPERSYNTH_STAGE3C_DIAGNOSTICS OR
         SORAOTO_SUPERSYNTH_STAGE3D_DIAGNOSTICS OR SORAOTO_SUPERSYNTH_STAGE3E_DIAGNOSTICS)
        message(FATAL_ERROR "Treble-hardness diagnostics are mutually exclusive with Stage3B/C/D/E diagnostics")
      endif()
      target_compile_definitions(${target} PRIVATE SORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS=1)
    endif()
  elseif(plugin STREQUAL "reverb")
    target_compile_options(${target} PRIVATE -O2)
  endif()

  set(link_options
    -nostdlib
    -Wl,--no-entry
    -Wl,--export-memory
    "-Wl,--initial-memory=${initial_memory}"
    -Wl,--max-memory=33554432
    -Wl,--stack-first
    -Wl,-z,stack-size=131072)
  foreach(symbol IN LISTS SORAOTO_PLUGIN_EXPORTS)
    list(APPEND link_options "-Wl,--export=${symbol}")
  endforeach()
  if(plugin STREQUAL "super-synth" AND SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS)
    list(APPEND link_options "-Wl,--export=soraoto_supersynth_guard_hit_count")
    list(APPEND link_options
      "-Wl,--export=soraoto_supersynth_guard_first_type"
      "-Wl,--export=soraoto_supersynth_guard_first_sample"
      "-Wl,--export=soraoto_supersynth_guard_first_peak_before_limit"
      "-Wl,--export=soraoto_supersynth_guard_max_peak_before_limit"
      "-Wl,--export=soraoto_supersynth_output_guard_first_type"
      "-Wl,--export=soraoto_supersynth_output_guard_first_sample"
      "-Wl,--export=soraoto_supersynth_output_guard_first_peak_before_limit")
    list(APPEND link_options "-Wl,--export=soraoto_supersynth_active_voice_count")
    if(grand_revision5)
      list(APPEND link_options
        "-Wl,--export=soraoto_supersynth_grand_contact_trace_reset"
        "-Wl,--export=soraoto_supersynth_grand_contact_trace_count"
        "-Wl,--export=soraoto_supersynth_grand_contact_trace_value"
        "-Wl,--export=soraoto_supersynth_grand_contact_voice_index_for_note"
        "-Wl,--export=soraoto_supersynth_grand_contact_voice_value"
        "-Wl,--export=soraoto_supersynth_grand_contact_diagnostic"
        "-Wl,--export=soraoto_supersynth_grand_lifecycle_diagnostic"
        "-Wl,--export=soraoto_supersynth_grand_lifecycle_test_profile_transition"
        "-Wl,--export=soraoto_supersynth_benchmark_soundboard"
        "-Wl,--export=soraoto_supersynth_benchmark_sympathetic"
        "-Wl,--export=soraoto_supersynth_soundboard_diag_reset"
        "-Wl,--export=soraoto_supersynth_soundboard_diag_sum_squares"
        "-Wl,--export=soraoto_supersynth_soundboard_diag_peak"
        "-Wl,--export=soraoto_supersynth_soundboard_diag_frames"
        "-Wl,--export=soraoto_supersynth_diagnostic_set_ablation_mask")
    else()
      list(APPEND link_options
        "-Wl,--export=soraoto_supersynth_grand_diagnostic")
    endif()
    if(SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE)
      list(APPEND link_options
        "-Wl,--export=soraoto_supersynth_acoustic_capture_begin_block"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_tap_count"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_tap_value"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_contact_count"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_contact_value"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_internal_frames"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_host_frames"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_overflow_count"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_nonfinite_count"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_duplicate_voice_frames"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_oversample_factor"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_block_start_low"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_block_start_high"
        "-Wl,--export=soraoto_supersynth_acoustic_capture_reset_seed")
    endif()
    if(SORAOTO_SUPERSYNTH_STAGE2M_DIAGNOSTICS)
      list(APPEND link_options
        "-Wl,--export=soraoto_supersynth_stage2m_set_factor_mask"
        "-Wl,--export=soraoto_supersynth_stage2m_get_factor_mask"
        "-Wl,--export=soraoto_supersynth_stage2m_hammer_diag_reset"
        "-Wl,--export=soraoto_supersynth_stage2m_hammer_diag_value")
      if(SORAOTO_SUPERSYNTH_STAGE3B_DIAGNOSTICS)
        list(APPEND link_options
          "-Wl,--export=soraoto_supersynth_stage3b_set_variant_mask"
          "-Wl,--export=soraoto_supersynth_stage3b_get_variant_mask")
      endif()
      if(SORAOTO_SUPERSYNTH_STAGE3C_DIAGNOSTICS)
        list(APPEND link_options
          "-Wl,--export=soraoto_supersynth_stage3c_set_variant_mask"
          "-Wl,--export=soraoto_supersynth_stage3c_get_variant_mask")
      endif()
      if(SORAOTO_SUPERSYNTH_STAGE3E_DIAGNOSTICS)
        list(APPEND link_options
          "-Wl,--export=soraoto_supersynth_stage3e_set_velocity_response"
          "-Wl,--export=soraoto_supersynth_stage3e_get_low"
          "-Wl,--export=soraoto_supersynth_stage3e_get_mid"
          "-Wl,--export=soraoto_supersynth_stage3e_get_bass_hardness")
      endif()
    endif()
    if(SORAOTO_SUPERSYNTH_TREBLE_HARDNESS_DIAGNOSTICS)
      list(APPEND link_options
        "-Wl,--export=soraoto_supersynth_treble_hardness_set_scale"
        "-Wl,--export=soraoto_supersynth_treble_hardness_get_scale")
    endif()
  endif()
  if(plugin STREQUAL "super-synth" AND SORAOTO_SUPERSYNTH_PHYSICAL_IDENTIFICATION_DIAGNOSTICS)
    list(APPEND link_options
      "-Wl,--export=soraoto_supersynth_physical_identification_set"
      "-Wl,--export=soraoto_supersynth_physical_identification_get"
      "-Wl,--export=soraoto_supersynth_physical_identification_observation_reset"
      "-Wl,--export=soraoto_supersynth_physical_identification_observation")
  endif()
  if(plugin STREQUAL "super-synth" AND SORAOTO_SUPERSYNTH_CONTACT_LOSS_DIAGNOSTICS)
    list(APPEND link_options
      "-Wl,--export=soraoto_supersynth_contact_loss_set"
      "-Wl,--export=soraoto_supersynth_contact_loss_get")
  endif()
  target_link_options(${target} PRIVATE ${link_options})

  set_target_properties(${target} PROPERTIES
    OUTPUT_NAME plugin
    SUFFIX .wasm
    RUNTIME_OUTPUT_DIRECTORY "${plugin_output_dir}")
  foreach(config DEBUG RELEASE RELWITHDEBINFO MINSIZEREL)
    set_target_properties(${target} PROPERTIES
      "RUNTIME_OUTPUT_DIRECTORY_${config}" "${plugin_output_dir}")
  endforeach()
  set_property(TARGET ${target} APPEND PROPERTY LINK_DEPENDS "${descriptor}")

  set(postprocess_args
    --input "$<TARGET_FILE:${target}>"
    --output "$<TARGET_FILE:${target}>"
    --descriptor "${descriptor}")
  if(plugin STREQUAL "super-synth")
    list(APPEND postprocess_args
      --interface "${plugin_dir}/interface.soraoto")
    set_property(TARGET ${target} APPEND PROPERTY LINK_DEPENDS
      "${plugin_dir}/interface.soraoto")
  endif()
  add_custom_command(TARGET ${target} POST_BUILD
    COMMAND "${Python3_EXECUTABLE}"
      "${PROJECT_SOURCE_DIR}/cmake/append_custom_sections.py"
      ${postprocess_args}
    VERBATIM)

  if(BUILD_TESTING AND SORAOTO_NODE_EXECUTABLE)
    file(GLOB plugin_tests CONFIGURE_DEPENDS
      "${plugin_dir}/test/*.test.js")
    foreach(test_file IN LISTS plugin_tests)
      get_filename_component(test_name "${test_file}" NAME_WE)
      # Revision 5 internals and the revision 6 key bank are tested in their own configurations.
      if(plugin STREQUAL "super-synth")
        if(NOT grand_revision5 AND test_name MATCHES "^(grand-contact-runtime|grand-parameter-lifecycle)$")
          continue()
        elseif(grand_revision5 AND test_name STREQUAL "grand-keybank-runtime")
          continue()
        endif()
      endif()
      add_test(NAME "wasm.${group}.${plugin}.${test_name}"
        COMMAND "${SORAOTO_NODE_EXECUTABLE}" "${test_file}")
      set(test_environment "SORAOTO_WASM_BUILD_DIR=${CMAKE_BINARY_DIR}")
      if(plugin STREQUAL "super-synth" AND test_name STREQUAL "grand-parameter-lifecycle")
        list(APPEND test_environment
          "ISSUE7_ENGINE2_REFERENCE_MODE=${SORAOTO_ENGINE2_REFERENCE_MODE}")
      endif()
      set_tests_properties("wasm.${group}.${plugin}.${test_name}" PROPERTIES
        ENVIRONMENT "${test_environment}")
    endforeach()
  endif()
endfunction()
