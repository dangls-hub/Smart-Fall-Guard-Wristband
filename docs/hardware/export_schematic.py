"""Export the EasyEDA Rev B sheets to SVG, PDF and a two-sheet PNG preview."""
import json
from pathlib import Path
from xml.etree.ElementTree import Element, SubElement, indent, tostring

import pymupdf
from PIL import Image

FOLDER = Path(__file__).resolve().parent


def draw_text(parent, x, y, color, family, size, text, anchor):
    SubElement(parent, 'text', {
        'x': x, 'y': y, 'fill': color, 'font-family': family,
        'font-size': size, 'text-anchor': anchor,
    }).text = text


def draw_shape(parent, shape):
    fields = shape.split('~')
    kind = fields[0]
    if kind == 'LIB':
        group = SubElement(parent, 'g')
        for part in shape.split('#@$')[1:]:
            draw_shape(group, part)
    elif kind == 'R':
        _, x, y, _, _, width, height, color, stroke, _, fill, *_ = fields
        SubElement(parent, 'rect', {
            'x': x, 'y': y, 'width': width, 'height': height,
            'stroke': color, 'stroke-width': stroke, 'fill': fill,
        })
    elif kind == 'E':
        _, x, y, rx, ry, color, stroke, _, fill, *_ = fields
        SubElement(parent, 'ellipse', {
            'cx': x, 'cy': y, 'rx': rx, 'ry': ry,
            'stroke': color, 'stroke-width': stroke, 'fill': fill,
        })
    elif kind == 'T':
        _, _, x, y, _, color, family, size = fields[:8]
        # EasyEDA exports use a literal tilde in some note text.
        draw_text(parent, x, y, color, family, size, '~'.join(fields[12:-4]), fields[-3])
    elif kind in ('W', 'PL'):
        _, points, color, width, _, fill, *_ = fields
        SubElement(parent, 'polyline', {
            'points': points, 'stroke': color, 'stroke-width': width, 'fill': fill,
            'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        })
    elif kind == 'N':
        _, _, _, _, color, label, _, anchor, x, y, family, size, _ = fields
        draw_text(parent, x, y, color, family, size, label, anchor)
    elif kind == 'P':
        _, _, line, name, number, *_ = shape.split('^^')
        path, color = line.split('~')
        SubElement(parent, 'path', {'d': path, 'stroke': color, 'fill': 'none'})
        for label in (name, number):
            visible, x, y, _, text, anchor, _, size = label.split('~')
            if visible == '1':
                draw_text(parent, x, y, color, 'Verdana', size, text, anchor)
    elif kind == 'J':
        _, x, y, radius, color, *_ = fields
        SubElement(parent, 'circle', {'cx': x, 'cy': y, 'r': radius, 'fill': color})
    elif kind == 'O':
        _, _, _, _, path, color, *_ = fields
        SubElement(parent, 'path', {'d': path, 'stroke': color, 'fill': 'none'})
    else:
        raise ValueError(f'Unsupported EasyEDA shape: {kind}')


def sheet_svg(sheet):
    data = sheet['dataStr']
    box = data['BBox']
    width, height = str(box['width']), str(box['height'])
    viewbox = f"{box['x']} {box['y']} {width} {height}"
    svg = Element('svg', {
        'xmlns': 'http://www.w3.org/2000/svg', 'width': width, 'height': height,
        'viewBox': viewbox,
    })
    SubElement(svg, 'title').text = sheet['title']
    SubElement(svg, 'rect', {'width': width, 'height': height, 'fill': '#fff'})
    for shape in data['shape']:
        draw_shape(svg, shape)
    indent(svg)
    return tostring(svg, encoding='utf-8', xml_declaration=True)


def main():
    source = json.loads((FOLDER / 'SmartFallGuard_RevB.json').read_text(encoding='utf-8'))
    svg_paths = (FOLDER / 'SmartFallGuard_RevB.svg', FOLDER / 'SmartFallGuard_RevB_SIGNAL_IO.svg')

    with pymupdf.open() as pdf:
        for sheet, path in zip(source['schematics'], svg_paths, strict=True):
            svg = sheet_svg(sheet)
            path.write_bytes(svg)
            with pymupdf.open(stream=svg, filetype='svg') as page:
                with pymupdf.open(stream=page.convert_to_pdf(), filetype='pdf') as vector_pdf:
                    pdf.insert_pdf(vector_pdf)

        pdf.set_metadata({'title': 'Smart Fall-Guard | Rev B | Power and Signal/I/O'})
        pdf.save(FOLDER.parent / 'hardware_schematic.pdf', deflate=True)
        previews = []
        for page in pdf:
            pixmap = page.get_pixmap(matrix=pymupdf.Matrix(2, 2), alpha=False)
            previews.append(Image.frombytes('RGB', (pixmap.width, pixmap.height), pixmap.samples))

    gap = 24
    width = max(page.width for page in previews)
    height = sum(page.height for page in previews) + gap * (len(previews) - 1)
    preview = Image.new('RGB', (width, height), '#e5e7eb')
    top = 0
    for page in previews:
        preview.paste(page, ((width - page.width) // 2, top))
        top += page.height + gap
    preview.save(FOLDER.parent / 'hardware_schematic.png', optimize=True)


if __name__ == '__main__':
    main()
