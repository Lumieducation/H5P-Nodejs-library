import { Readable } from 'stream';

/**
 * Serve a buffered library file in byte mode. Only expose the next chunk
 * when the consumer requests it, even for large MongoDB attachments.
 */
export default function libraryFileStream(data: Buffer): Readable {
    let offset = 0;
    return new Readable({
        read(size) {
            if (offset >= data.length) {
                this.push(null);
                return;
            }
            const chunk = data.subarray(offset, offset + size);
            offset += chunk.length;
            this.push(chunk);
        }
    });
}
