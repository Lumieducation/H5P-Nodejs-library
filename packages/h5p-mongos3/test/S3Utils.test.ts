import { Logger } from '@lumieducation/h5p-server';
import { vi } from 'vitest';

import { sanitizeFilename, validateFilename } from '../src/S3Utils';

describe('S3Utils', () => {
    describe('validateFilename', () => {
        it.each([/ /g, / /y])(
            'validates every filename independently with %s',
            (pattern) => {
                const filename = ' example.png';
                for (let attempt = 0; attempt < 2; attempt++) {
                    expect(() => validateFilename(filename, pattern)).toThrow(
                        expect.objectContaining({
                            errorId: 'illegal-filename',
                            httpStatusCode: 400,
                            replacements: { filename }
                        })
                    );
                }
                pattern.lastIndex = 1;
                expect(() => validateFilename(filename, pattern)).toThrow();
                expect(() =>
                    validateFilename('example.png', pattern)
                ).not.toThrow();
                expect(pattern.lastIndex).toBe(1);
            }
        );

        it('logs the rejection reason and preserves localization details', () => {
            const filename = 'images/synthetic label.png';
            const log = vi
                .spyOn(Logger.prototype, 'error')
                .mockImplementation(() => {});
            try {
                expect(() => validateFilename(filename)).toThrow(
                    expect.objectContaining({
                        errorId: 'illegal-filename',
                        httpStatusCode: 400,
                        replacements: { filename }
                    })
                );
                expect(log).toHaveBeenCalledWith(
                    'Found illegal character in filename'
                );
                expect(() =>
                    validateFilename('images/example.png')
                ).not.toThrow();
                expect(log).toHaveBeenCalledTimes(1);
            } finally {
                log.mockRestore();
            }
        });
    });

    describe('sanitizeFilename', () => {
        it('should leave valid filenames intact', () => {
            const sanitizedName1 = sanitizeFilename('images/file.jpg', 255);
            expect(sanitizedName1).toEqual('images/file.jpg');

            const sanitizedName2 = sanitizeFilename('file.any', 255);
            expect(sanitizedName2).toEqual('file.any');

            const sanitizedName3 = sanitizeFilename('file.any.jpg', 255);
            expect(sanitizedName3).toEqual('file.any.jpg');
        });

        it('should remove invalid characters', () => {
            const sanitizedName = sanitizeFilename(
                'i§$mages/äÜß`fileäüöä.j#pg*',
                255
            );
            expect(sanitizedName).toEqual('images/file.jpg');
        });

        it('should add a generic filename if all characters in a filename are invalid', () => {
            const sanitizedName = sanitizeFilename(
                'images/中文的名字.jpg',
                255
            );
            expect(sanitizedName).toEqual('images/file.jpg');
        });

        it('should work even if all characters are invalid', () => {
            const sanitizedName = sanitizeFilename(
                'images/中文的名字.中文',
                255
            );
            expect(sanitizedName).toEqual('images/file.');
        });

        it('should shorten long filenames', () => {
            const sanitizedName = sanitizeFilename(
                'images/aVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryVeryLongFilename.jpg',
                24
            );
            expect(sanitizedName).toEqual('images/aVeryVeryVery.jpg');
        });
    });
});
