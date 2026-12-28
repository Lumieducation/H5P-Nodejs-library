import escapeHtml from '../helpers/escapeHtml';
import serializeForInlineScript from '../helpers/serializeForInlineScript';
import { IPlayerModel } from '../types';

export default (
    model: IPlayerModel,
    showDownloadLink = true
): string => `<!doctype html>
<html class="h5p-iframe">
<head>
    <meta charset="utf-8">
   
    ${model.styles
        .map((style) => `<link rel="stylesheet" href="${style}"/>`)
        .join('\n    ')}
    ${model.scripts
        .map((script) => `<script src="${script}"></script>`)
        .join('\n    ')}

    <script>
        window.H5PIntegration = ${serializeForInlineScript(model.integration, 2)};
    </script>
</head>
<body>
    <div class="h5p-content" data-content-id="${escapeHtml(model.contentId)}"></div>
    ${showDownloadLink ? `<a href="${escapeHtml(model.downloadPath)}">Download</a>` : ''}
</body>
</html>`;
