/*
 * Persistent flash image for FRDM-MCXN236 (opt-in: -DTRIARCH_NXP_FLASH=ON).
 * Same section-table layout as sram.ld, which the SDK's MCUXpresso startup
 * (ResetISR) uses to copy .data from flash and zero .bss. Flash size is from
 * MCXN236_features.h (FSL_FEATURE_SYSCON_FLASH_SIZE_BYTES = 1 MiB at 0x0).
 * The RAM window is kept at the 128 KiB the SRAM image was verified with.
 */
ENTRY(ResetISR)

MEMORY
{
    FLASH (rx) : ORIGIN = 0x00000000, LENGTH = 1024K
    RAM (rwx)  : ORIGIN = 0x20000000, LENGTH = 128K
}

SECTIONS
{
    .text :
    {
        KEEP(*(.isr_vector))
        . = ALIGN(4);
        __data_section_table = .;
        LONG(LOADADDR(.data)); LONG(ADDR(.data)); LONG(SIZEOF(.data));
        __data_section_table_end = .;
        __bss_section_table = .;
        LONG(ADDR(.bss)); LONG(SIZEOF(.bss));
        __bss_section_table_end = .;
        *(.after_vectors*)
        *(.text .text.*)
        *(.rodata .rodata.*)
        . = ALIGN(4);
    } > FLASH
    .ARM.extab : { *(.ARM.extab*) } > FLASH
    .ARM.exidx : { __exidx_start = .; *(.ARM.exidx*) __exidx_end = .; } > FLASH
    .data : { *(.data .data.*) . = ALIGN(4); } > RAM AT > FLASH
    .bss (NOLOAD) :
    {
        *(.bss .bss.*)
        *(COMMON)
        . = ALIGN(8);
        end = .;
        _end = .;
    } > RAM
    _vStackTop = ORIGIN(RAM) + LENGTH(RAM);
    _vStackBase = _vStackTop - 4K;
    PROVIDE(__stack = _vStackTop);
    ASSERT(ADDR(.text) == ORIGIN(FLASH), "Vector table must start the flash image at 0x0")
    ASSERT(end < _vStackBase, "Connectivity firmware data overlaps the SRAM stack")
}
