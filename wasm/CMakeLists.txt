cmake_minimum_required(VERSION 3.21)
project(soraoto_wasm_plugins LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

include(CTest)
find_package(Python3 COMPONENTS Interpreter REQUIRED)
find_program(SORAOTO_NODE_EXECUTABLE NAMES node)
find_program(SORAOTO_NATIVE_C_COMPILER NAMES cc clang gcc)
include(cmake/wasm_plugin.cmake)

set(SORAOTO_GENERATED_DIR "${CMAKE_BINARY_DIR}/generated")
set(SORAOTO_PLUGIN_PATHS
  plugins/effects/gain
  plugins/effects/stereo-delay
  plugins/effects/channel-strip
  plugins/effects/sidechain
  plugins/effects/reverb
  plugins/effects/master-limiter
  plugins/dsp/drum-machine
  plugins/dsp/super-synth)
set(SORAOTO_METADATA_OUTPUTS)
set(SORAOTO_METADATA_INPUTS
  "${CMAKE_CURRENT_SOURCE_DIR}/cmake/generate_plugin_metadata.py"
  "${CMAKE_CURRENT_SOURCE_DIR}/cmake/super_synth_metadata.py"
  "${CMAKE_CURRENT_SOURCE_DIR}/cmake/super_synth_revision6.py")
foreach(plugin_path IN LISTS SORAOTO_PLUGIN_PATHS)
  get_filename_component(plugin "${plugin_path}" NAME)
  list(APPEND SORAOTO_METADATA_OUTPUTS
    "${SORAOTO_GENERATED_DIR}/${plugin}_descriptor.h"
    "${SORAOTO_GENERATED_DIR}/${plugin}_descriptor.cbor")
  list(APPEND SORAOTO_METADATA_INPUTS
    "${CMAKE_CURRENT_SOURCE_DIR}/${plugin_path}/descriptor.json")
endforeach()
list(APPEND SORAOTO_METADATA_OUTPUTS
  "${CMAKE_CURRENT_SOURCE_DIR}/shared/generated/super-synth_grand_revision6.h")
list(APPEND SORAOTO_METADATA_INPUTS
  "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/presets.json"
  "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/grand-revision6.json"
  "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/interface.soraoto")

add_custom_command(OUTPUT ${SORAOTO_METADATA_OUTPUTS}
  COMMAND "${Python3_EXECUTABLE}"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/generate_plugin_metadata.py"
    "${CMAKE_BINARY_DIR}"
  DEPENDS ${SORAOTO_METADATA_INPUTS}
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Generating plugin descriptors from JSON sources"
  VERBATIM)
add_custom_target(wasm_plugin_metadata DEPENDS ${SORAOTO_METADATA_OUTPUTS})

add_subdirectory(plugins/effects/gain)
add_subdirectory(plugins/effects/stereo-delay)
add_subdirectory(plugins/effects/channel-strip)
add_subdirectory(plugins/effects/sidechain)
add_subdirectory(plugins/effects/reverb)
add_subdirectory(plugins/effects/master-limiter)
add_subdirectory(plugins/dsp/drum-machine)
add_subdirectory(plugins/dsp/super-synth)

if(BUILD_TESTING AND SORAOTO_NODE_EXECUTABLE)
  file(GLOB SORAOTO_SHARED_WASM_TESTS CONFIGURE_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/test/*.test.js")
  foreach(test_file IN LISTS SORAOTO_SHARED_WASM_TESTS)
    get_filename_component(test_name "${test_file}" NAME_WE)
    add_test(NAME "wasm.${test_name}"
      COMMAND "${SORAOTO_NODE_EXECUTABLE}" "${test_file}")
    set_tests_properties("wasm.${test_name}" PROPERTIES
      ENVIRONMENT "SORAOTO_WASM_BUILD_DIR=${CMAKE_BINARY_DIR}")
  endforeach()
  add_test(NAME wasm.dsp.super-synth.supersynth-v9-production-lifecycle
    COMMAND "${SORAOTO_NODE_EXECUTABLE}"
      "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/test/tools/verify-supersynth-v9-production-lifecycle.cjs"
      --production-dir "${CMAKE_BINARY_DIR}"
      --output "${CMAKE_BINARY_DIR}/test-results/supersynth-v9-production-lifecycle.json")
  add_test(NAME wasm.dsp.super-synth.salamander-pitch-detector
    COMMAND "${SORAOTO_NODE_EXECUTABLE}"
      "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/test/tools/salamander-metrics.test.cjs")
  foreach(test_name piano-pitch-estimator piano-pitch-window-policy)
    add_test(NAME "wasm.dsp.super-synth.${test_name}"
      COMMAND "${SORAOTO_NODE_EXECUTABLE}" --test
        "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/test/tools/${test_name}.test.cjs")
  endforeach()
endif()

if(BUILD_TESTING)
  add_test(NAME wasm.super-synth-metadata
    COMMAND "${Python3_EXECUTABLE}"
      "${CMAKE_CURRENT_SOURCE_DIR}/cmake/test_super_synth_metadata.py")
  if(NOT SORAOTO_NATIVE_C_COMPILER)
    message(FATAL_ERROR "A host C compiler (cc, clang, or gcc) is required for the grand key bank test")
  endif()
  # Float key bank against the double-precision reference model; parts run in parallel under ctest -j.
  set(grand_keybank_test "${CMAKE_BINARY_DIR}/test/grand-keybank")
  add_custom_command(OUTPUT "${grand_keybank_test}"
    COMMAND "${CMAKE_COMMAND}" -E make_directory "${CMAKE_BINARY_DIR}/test"
    COMMAND "${SORAOTO_NATIVE_C_COMPILER}" -std=gnu11 -Wall -Wextra -Werror -Wno-psabi -Wno-unused-function -O3
      "-I${CMAKE_CURRENT_SOURCE_DIR}/shared"
      "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/test/grand-keybank.test.c"
      -lm -o "${grand_keybank_test}"
    DEPENDS
      wasm_plugin_metadata
      "${CMAKE_CURRENT_SOURCE_DIR}/shared/generated/super-synth_grand_revision6.h"
      "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/src/grand_keybank.h"
      "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/test/tools/issue7-v3-keybank-model.h"
      "${CMAKE_CURRENT_SOURCE_DIR}/plugins/dsp/super-synth/test/grand-keybank.test.c"
    VERBATIM)
  add_custom_target(wasm_grand_keybank_host_test ALL DEPENDS "${grand_keybank_test}")
  foreach(part compare energy tuning)
    foreach(rate 44100 48000)
      add_test(NAME "wasm.dsp.super-synth.grand-keybank-${part}-${rate}"
        COMMAND "${grand_keybank_test}" ${part} ${rate}
        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}")
    endforeach()
  endforeach()
endif()
