import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { pictureDetails, pictureFormat } from './picture-metadata.ts';
import { chunk, exif, jpeg, png, segment } from './test-pictures.ts';

const XMP_START = 'http://ns.adobe.com/xap/1.0/\0';
const NAMED = { artist: 'Greta Olsen', computer: 'Gretas iPhone', owner: 'G. Olsen' };
const TAKEN = { latitude: [59, 54, 30], longitude: [10, 45, 0], west: true } as const;

describe('what the file of a picture says', () => {
  it.each([true, false])('is read from a photo, little endian: %s', (isLittle) => {
    const data = exif({ ...NAMED, ...TAKEN, isLittle });
    const expected = [
      { what: 'person', text: 'Greta Olsen' },
      { what: 'device', text: 'Gretas iPhone' },
      { what: 'person', text: 'G. Olsen' },
      { what: 'position', text: '59.91, -10.75' },
    ];
    expect(pictureDetails(jpeg(segment(0xe1, 'Exif\0\0', data)))).toEqual(expected);
    expect(pictureDetails(png(chunk('eXIf', data)))).toEqual(expected);
  });

  it('is read from XMP and from the text of a PNG, and named once', () => {
    const xmp = `<x xmp:Tool="a" exif:GPSLatitude="59,54.6N" exif:GPSLongitude="10,45.0E">
      <dc:creator> <rdf:Seq><rdf:li>Greta Olsen</rdf:li></rdf:Seq></dc:creator></x>`;
    const expected = [
      { what: 'person', text: 'Greta Olsen' },
      { what: 'position', text: '59.91, 10.75' },
    ];
    expect(pictureDetails(jpeg(segment(0xe1, XMP_START, Buffer.from(xmp))))).toEqual(expected);
    const inPng = [
      chunk('tEXt', Buffer.from('Author\0Greta Olsen')),
      chunk('tEXt', Buffer.from('Software\0Some Tool')),
      chunk('iTXt', Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${xmp}`)),
    ];
    expect(pictureDetails(png(...inPng))).toEqual(expected);
  });

  it('is nothing for a plain picture, a position of zeros, or another format', () => {
    expect(pictureDetails(png())).toEqual([]);
    expect(pictureDetails(jpeg())).toEqual([]);
    const zeros = exif({ latitude: [0, 0, 0], longitude: [0, 0, 0] });
    expect(pictureDetails(jpeg(segment(0xe1, 'Exif\0\0', zeros)))).toEqual([]);
    expect(pictureDetails(Buffer.from('GIF89a and so on'))).toEqual([]);
    expect(pictureFormat(Buffer.alloc(0))).toBeNull();
  });
});

describe('a damaged or hostile picture', () => {
  const whole = jpeg(segment(0xe1, 'Exif\0\0', exif({ ...NAMED, ...TAKEN })));

  it('is read as far as it goes, wherever it is cut off', () => {
    for (let length = 0; length <= whole.length; length += 1) {
      expect(() => pictureDetails(whole.subarray(0, length))).not.toThrow();
    }
  });

  it('never makes Linie read outside of it, whichever byte is wrong', () => {
    for (let at = 0; at < whole.length; at += 1) {
      for (const value of [0, 1, 0x7f, 0xff]) {
        const damaged = Buffer.from(whole);
        damaged[at] = value;
        expect(() => pictureDetails(damaged)).not.toThrow();
      }
    }
  });

  it('is not worth much time', () => {
    const many = Array.from({ length: 200_000 }, () => chunk('tEXt', Buffer.from('Author\0')));
    const long = `<x ${'exif:GPSLatitude='.repeat(15_000)}<dc:creator>${' '.repeat(60_000)}`;
    const spent = cpuMsOf(() => {
      pictureDetails(png(Buffer.concat(many)));
      pictureDetails(png(chunk('iTXt', Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${long}`))));
      pictureDetails(png(chunk('tEXt', Buffer.from(`Author\0${'\u0001 '.repeat(500_000)}`))));
    });
    expect(spent).toBeLessThan(1_000);
  });
});
