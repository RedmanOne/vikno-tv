"use strict";

// Makes the phone remote's own certificate, so the remote can also be served over https:
// a phone's browser gives a page the microphone only there. Nobody signs it but the TV
// itself, so the phone's browser warns once and the person lets it through.
// Built by hand from Node's own crypto: the TV's old Node.js has nothing that makes certificates.

const crypto = require('crypto');

const VALID_DAYS = 730;
const DAY_MS = 24 * 60 * 60 * 1000;
const OID_ECDSA_SHA256 = [0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x02];
const OID_EC_PUBLIC_KEY = [0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01];
const OID_PRIME256V1 = [0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07];
const OID_COMMON_NAME = [0x06, 0x03, 0x55, 0x04, 0x03];
const OID_ALT_NAME = [0x06, 0x03, 0x55, 0x1D, 0x11];

// Node 4.4 has no Buffer.from
function bytes(data, encoding) {
    return new Buffer(data, encoding); // eslint-disable-line no-buffer-constructor
}

// One DER element: tag, length, content
function der(tag, content) {
    const body = Buffer.isBuffer(content) ? content : bytes(content);
    let head;
    if (body.length < 0x80) head = [tag, body.length];
    else if (body.length < 0x100) head = [tag, 0x81, body.length];
    else head = [tag, 0x82, body.length >> 8, body.length & 0xFF];
    return Buffer.concat([bytes(head), body]);
}

function seq() {
    return der(0x30, Buffer.concat([].slice.call(arguments).map((part) => Buffer.isBuffer(part) ? part : bytes(part))));
}

function bitString(content) {
    return der(0x03, Buffer.concat([bytes([0]), content]));
}

function two(n) {
    return (n < 10 ? '0' : '') + n;
}

function utcTime(ms) {
    const d = new Date(ms);
    return der(0x17, bytes(two(d.getUTCFullYear() % 100) + two(d.getUTCMonth() + 1) + two(d.getUTCDate()) +
        two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds()) + 'Z', 'ascii'));
}

function pem(label, data) {
    const lines = data.toString('base64').match(/.{1,64}/g).join('\n');
    return '-----BEGIN ' + label + '-----\n' + lines + '\n-----END ' + label + '-----\n';
}

// A certificate for the given address of this device in the home network ("192.168.0.5").
// Gives { key, cert, host, until }: both as PEM text, and the time the certificate ends.
function make(host) {
    const pair = crypto.createECDH('prime256v1');
    pair.generateKeys();
    const publicKey = pair.getPublicKey();
    let privateKey = pair.getPrivateKey();
    if (privateKey.length < 32) privateKey = Buffer.concat([bytes(new Array(32 - privateKey.length + 1).join('\0'), 'ascii'), privateKey]);

    const keyPem = pem('EC PRIVATE KEY', seq(
        der(0x02, [1]), der(0x04, privateKey), der(0xA0, bytes(OID_PRIME256V1)), der(0xA1, bitString(publicKey))));

    const now = Date.now();
    const until = now + VALID_DAYS * DAY_MS;
    const serial = crypto.randomBytes(8);
    serial[0] &= 0x7F;   // a serial number is positive
    serial[0] |= 0x01;   // and does not start with a zero byte
    const name = seq(der(0x31, seq(OID_COMMON_NAME, der(0x0C, bytes('Vikno', 'ascii')))));
    const address = bytes(host.split('.').map(Number));
    const extensions = der(0xA3, seq(seq(OID_ALT_NAME, der(0x04, seq(der(0x87, address))))));

    const body = seq(
        der(0xA0, der(0x02, [2])),
        der(0x02, serial),
        seq(OID_ECDSA_SHA256),
        name,
        seq(utcTime(now - DAY_MS), utcTime(until)),
        name,
        seq(seq(OID_EC_PUBLIC_KEY, OID_PRIME256V1), bitString(publicKey)),
        extensions);
    const signature = crypto.createSign('sha256').update(body).sign(keyPem);

    return { key: keyPem, cert: pem('CERTIFICATE', seq(body, seq(OID_ECDSA_SHA256), bitString(signature))), host: host, until: until };
}

module.exports = { make, DAY_MS };
