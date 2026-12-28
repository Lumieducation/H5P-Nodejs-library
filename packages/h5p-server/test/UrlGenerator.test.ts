import { describe, expect, it } from 'vitest';

import H5PConfig from '../src/implementation/H5PConfig';
import UrlGenerator from '../src/UrlGenerator';

import User from './User';

type QueryParam = { name: string; value: string };

function createUrlGenerator(
    queryParam: QueryParam | undefined,
    isProtected = true
): UrlGenerator {
    return new UrlGenerator(new H5PConfig(undefined), {
        protectAjax: isProtected,
        protectContentUserData: isProtected,
        protectSetFinished: isProtected,
        queryParamGenerator: () => queryParam as QueryParam
    });
}

const contentUserDataPath =
    '/h5p/contentUserData/:contentId/:dataType/:subContentId';

describe('UrlGenerator', () => {
    it('adds the CSRF query parameter to protected URLs', () => {
        const urlGenerator = createUrlGenerator({ name: '_csrf', value: 'x' });
        const user = new User();

        expect(urlGenerator.ajaxEndpoint(user)).toEqual(
            '/h5p/ajax?_csrf=x&action='
        );
        expect(urlGenerator.contentUserData(user, 'context')).toEqual(
            `${contentUserDataPath}?contextId=context&_csrf=x`
        );
        expect(urlGenerator.setFinished(user)).toEqual(
            '/h5p/finishedData?_csrf=x'
        );
    });

    it.each([
        ['undefined', undefined],
        ['an empty name and value', { name: '', value: '' }],
        ['an empty value', { name: '_csrf', value: '' }],
        ['an empty name', { name: '', value: 'x' }]
    ])('leaves out the parameter if the generator returns %s', (_, param) => {
        const urlGenerator = createUrlGenerator(param);
        const user = new User();

        expect(urlGenerator.ajaxEndpoint(user)).toEqual('/h5p/ajax?action=');
        expect(urlGenerator.contentUserData(user)).toEqual(contentUserDataPath);
        expect(urlGenerator.contentUserData(user, 'context')).toEqual(
            `${contentUserDataPath}?contextId=context`
        );
        expect(urlGenerator.setFinished(user)).toEqual('/h5p/finishedData');
    });

    it('leaves out the parameter if the routes are not protected', () => {
        const urlGenerator = createUrlGenerator(
            { name: '_csrf', value: 'x' },
            false
        );
        const user = new User();

        expect(urlGenerator.ajaxEndpoint(user)).toEqual('/h5p/ajax?action=');
        expect(urlGenerator.contentUserData(user)).toEqual(contentUserDataPath);
        expect(urlGenerator.setFinished(user)).toEqual('/h5p/finishedData');
    });
});
