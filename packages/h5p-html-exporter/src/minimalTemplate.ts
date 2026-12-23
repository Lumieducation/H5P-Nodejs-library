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
): string =>
    `
<!DOCTYPE html>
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
        ${scriptsBundle}</script>
        <style>${stylesBundle}</style>
    </head>
    <body>
        <div class="h5p-content lag" data-content-id="${escapeHtml(contentId)}"></div>                
    </body>
</html>`;
