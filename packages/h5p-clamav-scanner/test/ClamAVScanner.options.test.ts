import ClamAVScanner from '../src/ClamAVScanner';

const { init } = vi.hoisted(() => ({
    init: vi.fn().mockResolvedValue({
        getVersion: async () => 'test',
        scanner: 'clamscan'
    })
}));

vi.mock('clamscan', () => ({
    default: class {
        init = init;
    }
}));

beforeEach(() => {
    for (const key of Object.keys(process.env)) {
        if (/^CLAMD?SCAN_/.test(key)) vi.stubEnv(key, undefined);
    }
});

afterEach(() => {
    vi.unstubAllEnvs();
});

it('keeps explicit scanner settings when no environment overrides exist', async () => {
    const options = {
        debugMode: false,
        clamscan: { active: false },
        clamdscan: { host: 'scanner.test', port: 3310, localFallback: false }
    };
    await ClamAVScanner.create(options);
    expect(init).toHaveBeenCalledWith({
        removeInfected: false,
        quarantineInfected: false,
        scanRecursively: false,
        ...options
    });
});

it('overrides only the configured fields, including explicit false values', async () => {
    vi.stubEnv('CLAMDSCAN_PORT', '3320');
    vi.stubEnv('CLAMSCAN_DEBUG_MODE', 'false');
    vi.stubEnv('CLAMDSCAN_MULTISCAN', 'false');

    await ClamAVScanner.create({
        debugMode: true,
        clamdscan: { host: 'scanner.test', port: 3310, multiscan: true }
    });

    expect(init).toHaveBeenCalledWith(
        expect.objectContaining({
            debugMode: false,
            clamdscan: { host: 'scanner.test', port: 3320, multiscan: false }
        })
    );
});

it('still omits undefined settings and empty option groups', async () => {
    await ClamAVScanner.create({ clamdscan: { host: undefined } });
    expect(init).toHaveBeenCalledWith({
        removeInfected: false,
        quarantineInfected: false,
        scanRecursively: false
    });
});
