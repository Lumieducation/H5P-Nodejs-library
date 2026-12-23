import * as H5P from '@lumieducation/h5p-server';

/**
 * Escapes a value so that it can be used in HTML text and in quoted attributes.
 * Content titles are entered by authors and must not be interpreted as HTML.
 */
function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export default function render(
    editor: H5P.H5PEditor
): (req: any, res: any) => any {
    return async (req, res) => {
        const contentIds = await editor.contentManager.listContent();
        const contentObjects = await Promise.all(
            contentIds.map(async (id) => ({
                content: await editor.contentManager.getContentMetadata(
                    id,
                    req.user
                ),
                id
            }))
        );
        res.send(`
        <!doctype html>
        <html>
        <head>
            <meta charset="utf-8">
            <link rel="stylesheet" href="/bootstrap.min.css">
            <link rel="stylesheet" href="/fontawesome-free/css/all.min.css">
            <title>H5P NodeJs Demo</title>
        </head>
        <body>
            <div class="container">
                <h1>H5P NodeJs Demo</h1>
                <div class="alert alert-warning">This demo is for debugging and demonstration purposes only and not suitable for production use!</div>                
                <h2>
                    <span class="fa fa-file"></span> Existing content
                </h2>
                <a class="btn btn-primary my-2" href="${
                    editor.config.baseUrl
                }/new"><span class="fa fa-plus-circle m-2"></span>Create new content</a>
                <div class="list-group">
                ${contentObjects
                    .map(
                        (content) =>
                            `<div class="list-group-item">
                                <div class="d-flex w-10">
                                    <div class="me-auto p-2 align-self-center">
                                        <a href="${editor.config.baseUrl}${editor.config.playUrl}/${escapeHtml(content.id)}">
                                            <h5>${escapeHtml(content.content.title)}</h5>
                                        </a>
                                        <div class="small d-flex">                                            
                                            <div class="me-2">
                                                <span class="fa fa-book-open"></span>
                                                ${escapeHtml(content.content.mainLibrary)}
                                            </div>
                                            <div class="me-2">
                                                <span class="fa fa-fingerprint"></span>
                                                ${escapeHtml(content.id)}
                                            </div>
                                        </div>
                                    </div>
                                    <div class="p-2">                                        
                                        <a class="btn btn-secondary" href="${editor.config.baseUrl}/edit/${escapeHtml(content.id)}">
                                            <span class="fa fa-pencil-alt m-1"></span>
                                            edit
                                        </a>
                                    </div>
                                    <div class="p-2">
                                        <a class="btn btn-info" href="${editor.config.baseUrl}${editor.config.downloadUrl}/${escapeHtml(content.id)}">
                                            <span class="fa fa-file-download m-1"></span>
                                            download
                                        </a>
                                    </div>
                                    <div class="p-2">
                                        <a class="btn btn-info" href="${editor.config.baseUrl}/html/${escapeHtml(content.id)}">
                                            <span class="fa fa-file-download m-1"></span>
                                            download HTML
                                        </a>
                                    </div>
                                    <div class="p-2">
                                        <a class="btn btn-danger" href="${editor.config.baseUrl}/delete/${escapeHtml(content.id)}">
                                            <span class="fa fa-trash-alt m-1"></span>
                                            delete
                                        </a>
                                    </div>
                                </div>                                
                            </div>`
                    )
                    .join('')}
                </div>
                <hr/>
                <div id="content-type-cache-container"></div>
                <hr/>
                <div id="library-admin-container"></div>
            </div>

            <script src="/js/startPage.js"></script>
        </body>
        `);
    };
}
