#!/usr/bin/env python3
"""Pure-logic checks for the GlowClock 74HC595 frame.

This mirrors firmware/src/led_codec.h and layout.h.  It does not need hardware
or an ESP32 toolchain.
"""

from __future__ import annotations

import sys

BOARD_COUNT = 8
BLANK = 0xFF
BLANK_BYTE = 0xC0


def encode_led(index: int) -> int:
    if not 0 <= index < 10:
        return BLANK_BYTE
    col = index % 5
    row = index // 5
    if row == 0:
        return 0x80 | (1 << col)  # QH high, QG low
    return 0x40 | (1 << col)      # QG high, QH low


def encode_digit(digit: int, digit_map: list[int]) -> int:
    if not 0 <= digit <= 9:
        return BLANK_BYTE
    return encode_led(digit_map[digit])


def build_groups(hour: int, minute: int, second: int) -> list[int]:
    return [
        hour // 10,
        hour % 10,
        BLANK,
        minute // 10,
        minute % 10,
        BLANK,
        second // 10,
        second % 10,
    ]


def encode_frame(
    groups: list[int],
    digit_map: list[int] | None = None,
    board_map: list[int] | None = None,
) -> list[int]:
    if len(groups) != BOARD_COUNT:
        raise ValueError("groups must have 8 entries")
    digit_map = digit_map or list(range(10))
    board_map = board_map or list(range(BOARD_COUNT))

    physical = [BLANK_BYTE] * BOARD_COUNT
    for group_index, value in enumerate(groups):
        if value == BLANK:
            continue
        physical[board_map[group_index]] = encode_digit(value, digit_map)
    return physical


def chain_shift(physical: list[int]) -> list[int]:
    """Model 74HC595s wired board0 -> board1 -> ... -> board7.

    The firmware sends physical[7] first and physical[0] last, MSB first.
    Returns the final register value of each board.
    """
    registers = [0] * BOARD_COUNT
    for value in reversed(physical):
        for bit_index in range(7, -1, -1):
            carry = (value >> bit_index) & 1
            for board in range(BOARD_COUNT):
                next_carry = (registers[board] >> 7) & 1
                registers[board] = ((registers[board] << 1) | carry) & 0xFF
                carry = next_carry
    return registers


def parse_pattern(pattern: str) -> list[int]:
    if len(pattern) != 8:
        raise ValueError("pattern must be 8 chars")
    groups = []
    for char in pattern:
        if char in "_ -":
            groups.append(BLANK)
        elif char.isdigit():
            groups.append(int(char))
        else:
            raise ValueError(f"bad character: {char!r}")
    return groups


def check(condition: bool, message: str, failures: list[str]) -> None:
    if not condition:
        failures.append(message)


def main() -> int:
    failures: list[str] = []

    # 1. Single-LED byte encoding.
    expected_leds = {
        0: 0x81,
        1: 0x82,
        2: 0x84,
        3: 0x88,
        4: 0x90,
        5: 0x41,
        6: 0x42,
        7: 0x44,
        8: 0x48,
        9: 0x50,
    }
    for index, expected in expected_leds.items():
        check(encode_led(index) == expected, f"LED{index + 1}: {encode_led(index):#04x} != {expected:#04x}", failures)

    check(encode_led(10) == BLANK_BYTE, "out-of-range LED should be blank", failures)

    # 2. All ten LEDs must produce distinct bytes.
    codes = [encode_led(i) for i in range(10)]
    check(len(set(codes)) == 10, "LED codes are not unique", failures)

    # 3. Time layout.
    check(build_groups(15, 4, 9) == [1, 5, BLANK, 0, 4, BLANK, 0, 9], "15:04:09 groups", failures)
    check(build_groups(0, 0, 0) == [0, 0, BLANK, 0, 0, BLANK, 0, 0], "00:00:00 groups", failures)
    check(build_groups(23, 59, 59) == [2, 3, BLANK, 5, 9, BLANK, 5, 9], "23:59:59 groups", failures)

    # 4. The exact frame used in the docs.
    frame = encode_frame(build_groups(15, 4, 9))
    expected_frame = [0x82, 0x41, 0xC0, 0x81, 0x90, 0xC0, 0x81, 0x50]
    check(frame == expected_frame, f"15:04:09 frame {frame} != {expected_frame}", failures)

    # 5. 64-bit chain must reproduce the physical frame on the correct board.
    shifted = chain_shift(frame)
    check(shifted == frame, f"chain shift mismatch: {shifted} != {frame}", failures)

    # 6. Reversed board wiring must be corrected by board_map.
    reversed_map = list(reversed(range(BOARD_COUNT)))
    reversed_frame = encode_frame(build_groups(15, 4, 9), board_map=reversed_map)
    check(reversed_frame == list(reversed(expected_frame)), "reversed board frame", failures)
    check(chain_shift(reversed_frame) == reversed_frame, "reversed chain shift", failures)

    # 7. Reversed acrylic digit order must be corrected by digit_map.
    reversed_digits = list(reversed(range(10)))
    reversed_digit_frame = encode_frame(build_groups(1, 2, 3), digit_map=reversed_digits)
    expected_reversed = [
        encode_led(9),  # digit 0 -> LED index 9
        encode_led(8),  # digit 1 -> LED index 8
        0xC0,
        encode_led(9),  # digit 0 -> LED index 9
        encode_led(7),  # digit 2 -> LED index 7
        0xC0,
        encode_led(9),  # digit 0 -> LED index 9
        encode_led(6),  # digit 3 -> LED index 6
    ]
    check(reversed_digit_frame == expected_reversed, "reversed digit frame", failures)

    # 8. Pattern parser.
    check(parse_pattern("12_34_56") == [1, 2, BLANK, 3, 4, BLANK, 5, 6], "pattern parse", failures)
    try:
        parse_pattern("1234567")
        failures.append("short pattern should fail")
    except ValueError:
        pass

    # 9. Blank frame.
    blank_frame = encode_frame([BLANK] * 8)
    check(blank_frame == [0xC0] * 8, "blank frame", failures)
    check(chain_shift(blank_frame) == [0xC0] * 8, "blank chain", failures)

    print("GlowClock frame checks")
    print("======================")
    print(f"{'time':>8}  {'groups':<32}  bytes")
    for h, m, s in [(0, 0, 0), (9, 5, 3), (12, 34, 56), (15, 4, 9), (23, 59, 59)]:
        groups = build_groups(h, m, s)
        bytes_ = encode_frame(groups)
        shown = " ".join("__" if g == BLANK else str(g) for g in groups)
        print(f"{h:02d}:{m:02d}:{s:02d}  {shown:<32}  " + " ".join(f"{b:02X}" for b in bytes_))

    if failures:
        print("\nFAILED:")
        for failure in failures:
            print(f"  - {failure}")
        return 1

    print("\nAll frame checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
