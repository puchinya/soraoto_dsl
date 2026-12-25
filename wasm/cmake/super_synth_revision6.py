"""Validate the SuperSynth grand revision 6 physical data and emit its C header."""
import json
import math
from pathlib import Path

SCHEMA = {
    'string': {'length_key': 7, 'length_m': 7, 'tension_key': 6, 'tension_n': 6, 'inharmonicity_law': 4,
               'loss_law': 2, 'loss_key': 2, 'loss_scale': 2, 'damper_key': 3, 'damper_t60_s': 3, 'damper_felt_m': 3,
               'damper_position': None, 'damper_least': 3, 'damper_share': 3, 'damper_ease_s': 2, 'stretch_key': 18, 'stretch_cents': 18, 'unison_cents': (25, 3), 'unison_strike': (25, 3), 'damper_last_key': None},
    'hammer': {'key': 10, 'mass_kg': 10, 'stiffness': 10, 'exponent': 10, 'loss': 10, 'strike_key': 5,
               'strike_position': 5, 'midi_velocity': 6, 'launch_velocity_mps': 6},
    'board': {'frequency_hz': 24, 'q': 24, 'zone_strength': (24, 3), 'output': (24, 2)},
    'partial': {'port_db': (30, 42), 'loss_db': (30, 42), 'bend_cents': 30, 'strike_db': 30},
    'side': {'port': (30, 16), 'share': 30, 'loss_db': 30, 'cents': 30},
    'longitudinal': {'frequency_hz': (21, 4), 'gain_db': (21, 4), 'q': None, 'pan': 2},
    'case': {'frequency_hz': 96, 't60_s': 96, 'output': (96, 2)},
    'bed': {'time_ms': 4, 'force': 4, 'half_width_ms': None, 'gain': None, 'velocity_power': None, 'silent_key': None, 'full_key': None},
}
SIGNED = {('string', 'unison_cents'), ('string', 'unison_strike'), ('string', 'stretch_cents'), ('string', 'inharmonicity_law'), ('board', 'zone_strength'), ('board', 'output'),
          ('partial', 'port_db'), ('partial', 'loss_db'),
          ('side', 'port'), ('side', 'loss_db'), ('side', 'cents'), ('partial', 'bend_cents'), ('partial', 'strike_db'), ('longitudinal', 'gain_db'), ('case', 'output'), ('bed', 'force')}
ASCENDING = {'time_ms', 'stretch_key', 'damper_ease_s', 'damper_key', 'length_key', 'loss_key', 'tension_key', 'key', 'strike_key',
             'midi_velocity', 'launch_velocity_mps'}


def _number(value, where, signed):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f'{where} must be a finite number')
    if not signed and value <= 0:
        raise ValueError(f'{where} must be positive')
    return float(value)


def validate(data):
    if not isinstance(data, dict) or set(data) != {'kind', 'revision', 'provenance', *SCHEMA}:
        raise ValueError('revision 6 data has missing or unknown top-level fields')
    if data['kind'] != 'grand_physical_v3' or type(data['revision']) is not int or data['revision'] != 6:
        raise ValueError('revision 6 data must declare kind grand_physical_v3 and revision 6')
    out = {}
    for section, fields in SCHEMA.items():
        if not isinstance(data[section], dict) or set(data[section]) != set(fields):
            raise ValueError(f'{section} has missing or unknown fields')
        for name, shape in fields.items():
            value, where, signed = data[section][name], f'{section}.{name}', (section, name) in SIGNED
            if shape is None:
                out[section, name] = _number(value, where, signed)
                continue
            rows, columns = shape if isinstance(shape, tuple) else (shape, None)
            if not isinstance(value, list) or len(value) != rows:
                raise ValueError(f'{where} must have {rows} entries')
            if columns is None:
                flat = [_number(v, where, signed) for v in value]
                if name in ASCENDING and any(b <= a for a, b in zip(flat, flat[1:])):
                    raise ValueError(f'{where} must be strictly ascending')
            else:
                flat = []
                for row in value:
                    if not isinstance(row, list) or len(row) != columns:
                        raise ValueError(f'{where} rows must have {columns} entries')
                    flat.append([_number(v, where, signed) for v in row])
            out[section, name] = flat
    if any(abs(v) < 0.01 for row in out['side', 'port'] for v in row):
        raise ValueError('side.port must be at least 0.01 in size')
    return out


def header(path):
    data = validate(json.loads(Path(path).read_text(encoding='utf-8')))
    lines = ['/* Generated from grand-revision6.json. Do not edit. */', '#ifndef SORAOTO_GRAND_REVISION6_H',
             '#define SORAOTO_GRAND_REVISION6_H']
    for (section, name), value in data.items():
        symbol = f'kb6_{section}_{name}'
        if section == 'partial' and name in ('port_db', 'loss_db'):  # quarter dB
            steps = [[round(4 * v) for v in row] for row in value]
            if any(abs(v) > 127 for row in steps for v in row):
                raise ValueError(f'{section}.{name} must be within 31.75 dB')
            rows = ', '.join('{' + ', '.join(map(str, row)) + '}' for row in steps)
            lines.append(f'static const signed char kb6_partial_{name[:4]}_qdb[{len(value)}][{len(value[0])}] = {{{rows}}};')
            continue
        if isinstance(value, float):
            lines.append(f'static const double {symbol} = {value!r};')
        elif isinstance(value[0], list):
            rows = ', '.join('{' + ', '.join(map(repr, row)) + '}' for row in value)
            lines.append(f'static const double {symbol}[{len(value)}][{len(value[0])}] = {{{rows}}};')
        else:
            lines.append(f'static const double {symbol}[{len(value)}] = {{{", ".join(map(repr, value))}}};')
    return '\n'.join([*lines, '#endif', ''])
