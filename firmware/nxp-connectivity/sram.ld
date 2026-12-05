/* RAM-only bench application (copied from firmware/nxp-heartbeat). The debugger loads it without a flash image. */
ENTRY(ResetISR)

MEMORY
{
    RAM (rwx) : ORIGIN = 0x20000000, LENGTH = 128K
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
    } > RAM
    .ARM.extab : { *(.ARM.extab*) } > RAM
    .ARM.exidx : { __exidx_start = .; *(.ARM.exidx*) __exidx_end = .; } > RAM
    .data : { *(.data .data.*) . = ALIGN(4); } > RAM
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
    ASSERT(end < _vStackBase, "Connectivity firmware code or data overlaps the SRAM stack")
}
