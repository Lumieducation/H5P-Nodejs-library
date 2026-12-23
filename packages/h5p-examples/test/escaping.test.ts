import express from 'express';
import supertest from 'supertest';

import expressRoutes from '../src/expressRoutes';
import startPageRenderer from '../src/startPageRenderer';

const payload = '<img src=x onerror="alert(1)">';
const escaped = '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;';

describe('start page', () => {
    const renderStartPage = async (
        id: string,
        title: string,
        mainLibrary: string = 'H5P.Blanks'
    ): Promise<string> => {
        const app = express();
        app.get(
            '/',
            startPageRenderer({
                config: { baseUrl: '/h5p', playUrl: '/play' },
                contentManager: {
                    getContentMetadata: async () => ({ mainLibrary, title }),
                    listContent: async () => [id]
                }
            } as any)
        );
        return (await supertest(app).get('/').expect(200)).text;
    };

    it('escapes the id, title and main library of content', async () => {
        const html = await renderStartPage(payload, payload, payload);
        expect(html).not.toContain('<img');
        expect(html).toContain(`<h5>${escaped}</h5>`);
        expect(html).toContain(`href="/h5p/play/${escaped}"`);
        expect(html).toContain(`href="/h5p/delete/${escaped}"`);
    });

    it.each([
        // The H5P editor stores quotes and tags as entities.
        [
            'O&#039;Brien &lt;3 &quot;x&quot;',
            'O&#039;Brien &lt;3 &quot;x&quot;'
        ],
        ['&#x27;', '&#x27;'],
        ['Tom & Jerry', 'Tom &amp; Jerry'],
        ["Conan O'Brien", 'Conan O&#39;Brien']
    ])('does not escape the title %j twice', async (title, expected) => {
        expect(await renderStartPage('1', title)).toContain(
            `<h5>${expected}</h5>`
        );
    });
});

describe('error pages', () => {
    const app = express();
    app.use(
        expressRoutes(
            {
                config: { playUrl: '/play' },
                deleteContent: async () => {
                    throw new Error(payload);
                }
            } as any,
            {
                render: async () => {
                    throw new Error(payload);
                }
            } as any
        )
    );

    it('escapes error messages when deleting fails', async () => {
        const response = await supertest(app).get('/delete/1').expect(500);
        expect(response.text).toContain(
            `Error deleting content: ${escaped}<br/>`
        );
        expect(response.text).not.toContain('<img');
    });

    it('sends error messages as plain text when playing fails', async () => {
        const response = await supertest(app)
            .get('/play/1')
            .expect(500)
            .expect('Content-Type', /^text\/plain/);
        expect(response.text).toEqual(payload);
    });
});
