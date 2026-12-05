cmake_minimum_required(VERSION 3.20)
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
project(triarch_nxp_heartbeat C)

set(MCUX_SDK_ROOT "" CACHE PATH "Path to the extracted MCUXpresso SDK for MCXN236")
set(device "${MCUX_SDK_ROOT}/devices/MCXN236")
set(drivers "${device}/drivers")
set(board "${MCUX_SDK_ROOT}/boards/frdmmcxn236/demo_apps/hello_world")

if(NOT EXISTS "${device}/mcuxpresso/startup_mcxn236.c" OR NOT EXISTS "${board}/board.h")
    message(FATAL_ERROR "MCUX_SDK_ROOT must point to the MCXN236 SDK package containing the FRDM hello_world example")
endif()

add_executable(triarch_nxp_heartbeat
    main.c
    "${device}/mcuxpresso/startup_mcxn236.c"
    "${device}/system_MCXN236.c"
    "${board}/clock_config.c"
    "${board}/pin_mux.c"
    "${drivers}/fsl_clock.c"
    "${drivers}/fsl_common.c"
    "${drivers}/fsl_common_arm.c"
    "${drivers}/fsl_lpflexcomm.c"
    "${drivers}/fsl_lpuart.c"
    "${drivers}/fsl_reset.c"
    "${drivers}/fsl_spc.c"
)
target_include_directories(triarch_nxp_heartbeat PRIVATE
    "${device}" "${device}/periph1" "${drivers}" "${board}"
    "${MCUX_SDK_ROOT}/CMSIS/Core/Include"
)
target_compile_definitions(triarch_nxp_heartbeat PRIVATE CPU_MCXN236VDF __MCUXPRESSO __USE_CMSIS)
set(arch_flags -mcpu=cortex-m33 -mthumb -mfpu=fpv5-sp-d16 -mfloat-abi=hard)
target_compile_options(triarch_nxp_heartbeat PRIVATE ${arch_flags} -Os -ffunction-sections -fdata-sections)
target_link_options(triarch_nxp_heartbeat PRIVATE
    ${arch_flags} -nostartfiles -Wl,--gc-sections
    --specs=nano.specs --specs=nosys.specs "-T${CMAKE_CURRENT_SOURCE_DIR}/sram.ld"
)
set_target_properties(triarch_nxp_heartbeat PROPERTIES SUFFIX ".elf" LINK_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/sram.ld")
