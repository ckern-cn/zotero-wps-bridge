'use strict';

/*
 * Regression corpus built from real Word/WPS .docx structures:
 *   - word-citation.docx: body citation + bibliography, field codes split
 *     across runs, ZOTERO_PREF custom properties split across chunks.
 *   - notes-temp.docx: body, footnote, endnote citations and a TEMP field.
 *   - legacy-document-data.docx: legacy XML document data using Field type.
 *   - zotero-transfer.docx: exported transfer document with Zotero hyperlinks.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const P = require(path.join(__dirname, '..', 'src', 'shared', 'protocol.js'));
const FIXTURES = path.join(__dirname, 'fixtures');

function readZip(file) {
    const buffer = fs.readFileSync(path.join(FIXTURES, file));
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
        if (buffer.readUInt32LE(i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    assert.ok(eocd >= 0, file + ' must be a ZIP archive');
    const entryCount = buffer.readUInt16LE(eocd + 10);
    let offset = buffer.readUInt32LE(eocd + 16);
    const entries = {};
    for (let i = 0; i < entryCount; i++) {
        assert.equal(buffer.readUInt32LE(offset), 0x02014b50,
            'central directory entry expected');
        const method = buffer.readUInt16LE(offset + 10);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const localOffset = buffer.readUInt32LE(offset + 42);
        const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
        assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50,
            'local header expected for ' + name);
        const localNameLength = buffer.readUInt16LE(localOffset + 26);
        const localExtraLength = buffer.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLength + localExtraLength;
        const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
        let data;
        if (method === 0) {
            data = Buffer.from(compressed);
        }
        else if (method === 8) {
            data = zlib.inflateRawSync(compressed);
        }
        else {
            throw new Error('Unsupported ZIP method ' + method + ' in ' + name);
        }
        entries[name] = data.toString('utf8');
        offset += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
}

function decodeXml(text) {
    return String(text || '')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function extractFieldCodes(xml) {
    const fields = [];
    let current = null;
    const tokenRe = /<w:(instrText|fldChar)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/w:\1>)/g;
    let match;
    while ((match = tokenRe.exec(xml || ''))) {
        const tag = match[1];
        if (tag === 'fldChar') {
            const type = /w:fldCharType="([^"]+)"/.exec(match[2] || '');
            const value = type && type[1];
            if (value === 'begin') {
                current = '';
            }
            else if (value === 'separate' || value === 'end') {
                if (current !== null) {
                    fields.push(current);
                    current = null;
                }
            }
        }
        else if (current !== null) {
            current += decodeXml(match[3] || '');
        }
    }
    assert.equal(current, null, 'unterminated Word field in document XML');
    return fields;
}

function extractCustomProps(xml) {
    const props = [];
    const propRe = /<property\b([^>]*)>([\s\S]*?)<\/property>/g;
    let match;
    while ((match = propRe.exec(xml || ''))) {
        const nameMatch = /\bname="([^"]+)"/.exec(match[1]);
        if (!nameMatch) {
            continue;
        }
        const valueMatch = /<vt:lpwstr[^>]*>([\s\S]*?)<\/vt:lpwstr>/.exec(match[2]);
        props.push({
            name: decodeXml(nameMatch[1]),
            value: valueMatch ? decodeXml(valueMatch[1]) : ''
        });
    }
    return props;
}

function zoteroPrefChunks(entries) {
    const chunks = extractCustomProps(entries['docProps/custom.xml'])
        .map(prop => {
            const match = /^ZOTERO_PREF(?:_(\d+))?$/.exec(prop.name);
            return match ? {
                index: match[1] ? parseInt(match[1], 10) : 0,
                value: prop.value
            } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.index - b.index);
    return chunks;
}

function extractHyperlinks(entries) {
    const rels = entries['word/_rels/document.xml.rels'] || '';
    const targets = {};
    const relRe = /<Relationship\b([^>]*)\/>/g;
    let match;
    while ((match = relRe.exec(rels))) {
        const id = /\bId="([^"]+)"/.exec(match[1]);
        const target = /\bTarget="([^"]+)"/.exec(match[1]);
        if (id && target) {
            targets[id[1]] = decodeXml(target[1]);
        }
    }
    const links = [];
    const linkRe = /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>/g;
    while ((match = linkRe.exec(entries['word/document.xml'] || ''))) {
        const id = /\br:id="([^"]+)"/.exec(match[1]);
        let text = '';
        const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
        let textMatch;
        while ((textMatch = textRe.exec(match[2]))) {
            text += decodeXml(textMatch[1]);
        }
        links.push({ id: id ? id[1] : '', target: id ? targets[id[1]] : null, text });
    }
    return links;
}

function assertFieldRoundTrip(code) {
    const http = P.toHTTPFieldCode(code);
    const word = P.toWPSFieldCode(http);
    assert.equal(packFieldRoundTrip(word), packFieldRoundTrip(code));
    const parsed = P.parseFieldCode(code);
    assert.ok(parsed, 'field code should parse: ' + code);
    assert.equal(P.isZoteroFieldCode(code), true);
    const reparsed = P.parseFieldCode(word);
    assert.equal(reparsed.type, parsed.type);
    assert.deepEqual(reparsed.json, parsed.json);
    return parsed;
}

function packFieldRoundTrip(code) {
    const parsed = P.parseFieldCode(code);
    if (!parsed || !parsed.json) {
        return P.toHTTPFieldCode(code);
    }
    const head = parsed.type === 'citation' ? P.CITATION : P.BIBLIOGRAPHY;
    const suffix = parsed.type === 'bibliography' ? P.BIBLIOGRAPHY_SUFFIX : '';
    return head + JSON.stringify(parsed.json) + suffix;
}

test('Word citation fixture round-trips split field codes and document data', () => {
    const entries = readZip('word-citation.docx');
    const fields = extractFieldCodes(entries['word/document.xml']);
    assert.equal(fields.length, 2);

    const citation = assertFieldRoundTrip(fields[0]);
    assert.equal(citation.type, 'citation');
    assert.equal(citation.json.citationID, 'a1B2c3D4');
    assert.equal(citation.json.properties.noteIndex, 0);
    assert.equal(citation.json.citationItems[0].itemData.title,
        'A Long Title Used to Exercise Split Word Field Runs');

    const bibliography = assertFieldRoundTrip(fields[1]);
    assert.equal(bibliography.type, 'bibliography');
    assert.equal(bibliography.json.bibliography[0].id, 'ITEM1');
    assert.match(fields[1], /CSL_BIBLIOGRAPHY\s*$/);

    const updated = P.setNoteIndex(fields[0], 4);
    const updatedParsed = P.parseFieldCode(updated);
    assert.equal(updatedParsed.json.properties.noteIndex, 4);
    assert.equal(updatedParsed.json.citationID, 'a1B2c3D4');

    const chunks = zoteroPrefChunks(entries);
    assert.ok(chunks.length >= 2, 'document data should span multiple chunks');
    assert.ok(chunks.every(chunk => chunk.value.length <= P.CHUNK_SIZE));
    const raw = chunks.map(chunk => chunk.value).join('');
    const stored = JSON.parse(raw);
    assert.equal(stored.prefs.fieldType, 'Field');

    const forZotero = JSON.parse(P.docDataForZotero(raw));
    assert.equal(forZotero.prefs.fieldType, 'Http');
    assert.equal(forZotero.prefs.locale, 'en-US');
    assert.equal(forZotero.prefs.sessionID, 'fixture-session-0001');

    const forWps = JSON.parse(P.docDataForWPS(JSON.stringify(forZotero)));
    assert.equal(forWps.prefs.fieldType, 'Field');
    assert.deepEqual(forWps, stored);
});

test('footnote, endnote, and TEMP fixture preserves note indexes and field types', () => {
    const entries = readZip('notes-temp.docx');
    const bodyFields = extractFieldCodes(entries['word/document.xml']);
    assert.equal(bodyFields.length, 2);
    assert.equal(assertFieldRoundTrip(bodyFields[0]).json.citationID, 'b0dY0001');
    assert.equal(assertFieldRoundTrip(bodyFields[0]).json.properties.noteIndex, 0);

    const temp = assertFieldRoundTrip(bodyFields[1]);
    assert.equal(temp.type, 'temp');
    assert.equal(P.toHTTPFieldCode(bodyFields[1]), 'TEMP');

    const footnoteFields = extractFieldCodes(entries['word/footnotes.xml']);
    assert.equal(footnoteFields.length, 1);
    const footnote = assertFieldRoundTrip(footnoteFields[0]);
    assert.equal(footnote.type, 'citation');
    assert.equal(footnote.json.citationID, 'f00tN0te');
    assert.equal(P.getNoteIndex(footnoteFields[0], 0), 1);
    assert.equal(footnote.json.citationItems[0].itemData.author[0].family, 'Smith');

    const endnoteFields = extractFieldCodes(entries['word/endnotes.xml']);
    assert.equal(endnoteFields.length, 1);
    const endnote = assertFieldRoundTrip(endnoteFields[0]);
    assert.equal(endnote.type, 'citation');
    assert.equal(endnote.json.citationID, '3ndN0teX');
    assert.equal(P.getNoteIndex(endnoteFields[0], 0), 2);
    assert.equal(endnote.json.citationItems[0].itemData.author[0].family, 'Jones');

    const changed = P.parseFieldCode(P.setNoteIndex(footnoteFields[0], 7));
    assert.equal(changed.json.properties.noteIndex, 7);
    assert.equal(changed.json.citationID, 'f00tN0te');
});

test('legacy document data fixture converts Field prefs to Http and back', () => {
    const entries = readZip('legacy-document-data.docx');
    const raw = zoteroPrefChunks(entries).map(chunk => chunk.value).join('');
    assert.match(raw, /<pref name="fieldType" value="Field"\/>/);

    const forZotero = P.docDataForZotero(raw);
    assert.match(forZotero, /<pref name="fieldType" value="Http"\/>/);
    assert.match(forZotero, /chicago-author-date/);
    assert.match(P.docDataForWPS(forZotero),
        /<pref name="fieldType" value="Field"\/>/);

    const fields = extractFieldCodes(entries['word/document.xml']);
    assert.equal(fields.length, 2);
    assert.equal(assertFieldRoundTrip(fields[0]).type, 'citation');
    assert.equal(assertFieldRoundTrip(fields[1]).type, 'bibliography');

    const legacyJson = JSON.stringify({
        dataVersion: 4,
        prefs: { fieldType: 'Field', locale: 'zh-CN' }
    });
    const converted = JSON.parse(P.docDataForZotero(JSON.stringify(legacyJson)));
    assert.equal(converted.prefs.fieldType, 'Http');
    assert.equal(converted.prefs.locale, 'zh-CN');
});

test('Zotero transfer fixture exposes exported hyperlink field codes and prefs', () => {
    const entries = readZip('zotero-transfer.docx');
    const links = extractHyperlinks(entries);
    assert.equal(links.length, 2);
    assert.ok(links.every(link => link.target === P.ZOTERO_LINK));

    const citation = assertFieldRoundTrip(links[0].text);
    assert.equal(citation.type, 'citation');
    assert.equal(citation.json.citationID, 'a1B2c3D4');
    const bibliography = assertFieldRoundTrip(links[1].text);
    assert.equal(bibliography.type, 'bibliography');
    assert.equal(bibliography.json.bibliography[0].id, 'ITEM1');

    const documentXml = entries['word/document.xml'];
    const prefsMatch = /DOCUMENT_PREFERENCES ([\s\S]*?)<\/w:t>/.exec(documentXml);
    assert.ok(prefsMatch, 'transfer document should contain preference text');
    const prefsText = decodeXml(prefsMatch[1]);
    const prefs = JSON.parse(P.docDataForZotero(prefsText));
    assert.equal(prefs.prefs.fieldType, 'Http');
});
