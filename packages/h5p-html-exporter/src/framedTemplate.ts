import {
    escapeHtml,
    IIntegration,
    serializeForInlineScript
} from '@lumieducation/h5p-server';

export default (
    integration: IIntegration,
    scriptsBundle: string,
    stylesBundle: string,
    contentId: string
): string => `
<!doctype html>
    <html class="h5p-iframe">
    <head>
        <meta charset="utf-8">                    
        <script>H5PIntegration = ${serializeForInlineScript({
            ...integration,
            baseUrl: '.',
            url: '.',
            ajax: { setFinished: '', contentUserData: '' },
            saveFreq: false,
            libraryUrl: ''
        })};

        if (new URLSearchParams(window.location.search).get('embed') == 'true') {
            H5PIntegration.contents[${serializeForInlineScript(`cid-${contentId}`)}].displayOptions.embed = false;
        } else {
            H5PIntegration.contents[${serializeForInlineScript(`cid-${contentId}`)}].embedCode = '<iframe src="' + window.location.protocol + "//" + window.location.host + window.location.pathname + '?embed=true' + '" width=":w" height=":h" frameborder="0" allowfullscreen="allowfullscreen"></iframe>';
            H5PIntegration.contents[${serializeForInlineScript(`cid-${contentId}`)}].resizeCode = '';
        }
            
        ${scriptsBundle}</script>
        <style>${stylesBundle}</style>
    </head>
    <body>
        <div class="h5p-content lag" data-content-id="${escapeHtml(contentId)}"></div>                
    </body>
</html>`;
