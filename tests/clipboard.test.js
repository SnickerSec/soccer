import { jest, describe, test, expect, afterEach } from '@jest/globals';
import { copyText } from '../src/modules/clipboard.js';

const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const withClipboard = (clipboard) =>
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true });

afterEach(() => {
    if (real) Object.defineProperty(globalThis, 'navigator', real);
    else delete globalThis.navigator;
});

describe('copyText', () => {
    test('is true once the browser has taken the text', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        withClipboard({ writeText });
        expect(await copyText('hello')).toBe(true);
        expect(writeText).toHaveBeenCalledWith('hello');
    });

    test('is false when the browser refuses', async () => {
        withClipboard({ writeText: () => Promise.reject(new Error('NotAllowedError')) });
        expect(await copyText('hello')).toBe(false);
    });

    test('is false when there is no clipboard at all', async () => {
        withClipboard(undefined);
        expect(await copyText('hello')).toBe(false);
    });
});
