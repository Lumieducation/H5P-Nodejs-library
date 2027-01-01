import { Logger, MalwareScanResult } from '@lumieducation/h5p-server';

import ClamAVScanner from '../src/ClamAVScanner';

const { scanFile, scanStream, getVersion } = vi.hoisted(() => ({
    scanFile: vi.fn(),
    scanStream: vi.fn(),
    getVersion: vi.fn().mockResolvedValue('private-version')
}));

vi.mock('clamscan', () => ({
    default: class {
        async init() {
            return {
                scanner: 'clamdscan',
                settings: { clamdscan: { host: 'scanner.test' } },
                getVersion,
                scanFile,
                scanStream
            };
        }
    }
}));

const upload = {
    name: 'private-upload.txt',
    mimetype: 'text/plain',
    data: Buffer.from('test'),
    size: 4
};

function observeLogs() {
    const debug = vi
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation(() => {});
    const info = vi
        .spyOn(Logger.prototype, 'info')
        .mockImplementation(() => {});
    const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
    return {
        debug,
        info,
        error,
        check() {
            for (const spy of [debug, info, error]) {
                for (const args of spy.mock.calls) {
                    expect(args).toHaveLength(1);
                    expect(typeof args[0]).toBe('string');
                    expect(args[0]).not.toContain('private-');
                }
            }
        }
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

it('checks the scanner version without logging it or the connection settings', async () => {
    const log = observeLogs();
    vi.stubEnv('CLAMDSCAN_HOST', 'private-host.test');
    await ClamAVScanner.create();
    expect(getVersion).toHaveBeenCalledOnce();
    expect(log.debug).toHaveBeenCalled();
    log.check();
});

it('keeps clean and infected results while omitting names and signatures from logs', async () => {
    const scanner = await ClamAVScanner.create();
    const log = observeLogs();
    scanFile.mockResolvedValueOnce({ isInfected: false });
    scanStream.mockResolvedValueOnce({
        isInfected: true,
        viruses: ['private-first', 'private-second']
    });

    expect(await scanner.scan(upload.name)).toEqual({
        result: MalwareScanResult.Clean
    });
    expect(await scanner.scanBuffer(upload)).toEqual({
        result: MalwareScanResult.MalwareFound,
        viruses: 'private-first,private-second'
    });
    expect(log.debug).toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledOnce();
    log.check();
});

it('reports the failing stage without exposing the driver exception or upload name', async () => {
    const scanner = await ClamAVScanner.create();
    const log = observeLogs();
    scanFile.mockRejectedValueOnce(new Error('private-path'));
    scanStream.mockRejectedValueOnce('private-response');
    const expected = { result: MalwareScanResult.NotScanned };
    expect(await scanner.scan(upload.name)).toEqual(expected);
    expect(await scanner.scanBuffer(upload)).toEqual(expected);
    expect(log.error).toHaveBeenCalledTimes(2);
    log.check();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('file'));
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('buffer'));
});
