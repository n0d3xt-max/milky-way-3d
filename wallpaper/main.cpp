#include <QApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHostAddress>
#include <QTcpServer>
#include <QTcpSocket>
#include <QUrl>
#include <QWebEngineSettings>
#include <QWebEngineView>
#include <QWindow>
#include <LayerShellQt/Window>

namespace {

QByteArray mimeTypeFor(const QString& path) {
    if (path.endsWith(".html")) return "text/html; charset=utf-8";
    if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript; charset=utf-8";
    if (path.endsWith(".css")) return "text/css; charset=utf-8";
    if (path.endsWith(".json")) return "application/json; charset=utf-8";
    if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
    if (path.endsWith(".png")) return "image/png";
    if (path.endsWith(".svg")) return "image/svg+xml";
    if (path.endsWith(".woff2")) return "font/woff2";
    if (path.endsWith(".bin")) return "application/octet-stream";
    return "application/octet-stream";
}

class LocalStaticServer : public QTcpServer {
public:
    explicit LocalStaticServer(QString rootDir, QObject* parent = nullptr)
        : QTcpServer(parent), m_root(std::move(rootDir)) {
        connect(this, &QTcpServer::newConnection, this, [this]() {
            while (auto* sock = nextPendingConnection()) {
                connect(sock, &QTcpSocket::readyRead, sock, [this, sock]() {
                    const QByteArray req = sock->readAll();
                    const int firstLineEnd = req.indexOf("\r\n");
                    const QByteArray firstLine = firstLineEnd > 0 ? req.left(firstLineEnd) : req;
                    const QList<QByteArray> parts = firstLine.split(' ');
                    const QByteArray method = parts.size() >= 1 ? parts[0].toUpper() : QByteArrayLiteral("GET");
                    QString relPath = parts.size() >= 2 ? QString::fromUtf8(parts[1]) : QStringLiteral("/");

                    const int qIdx = relPath.indexOf('?');
                    if (qIdx >= 0) relPath = relPath.left(qIdx);
                    if (relPath == "/") relPath = "/index.html";

                    const QString cleanRel = QDir::cleanPath(relPath).mid(1);
                    const QString fullPath = QDir(m_root).filePath(cleanRel);
                    const QFileInfo fi(fullPath);

                    if (!fi.exists() || !fi.isFile() || !fi.canonicalFilePath().startsWith(QFileInfo(m_root).canonicalFilePath())) {
                        sock->write("HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found");
                        sock->disconnectFromHost();
                        return;
                    }

                    QFile file(fullPath);
                    if (!file.open(QIODevice::ReadOnly)) {
                        sock->write("HTTP/1.1 500 Error\r\nContent-Length: 5\r\nConnection: close\r\n\r\nError");
                        sock->disconnectFromHost();
                        return;
                    }

                    const QByteArray body = file.readAll();
                    const QByteArray header =
                        "HTTP/1.1 200 OK\r\n"
                        "Content-Type: " + mimeTypeFor(fullPath) + "\r\n"
                        "Content-Length: " + QByteArray::number(body.size()) + "\r\n"
                        "Connection: close\r\n\r\n";
                    sock->write(header);
                    if (method != "HEAD") {
                        sock->write(body);
                    }
                    sock->disconnectFromHost();
                });
                connect(sock, &QTcpSocket::disconnected, sock, &QObject::deleteLater);
            }
        });
    }

private:
    QString m_root;
};

} // namespace

int main(int argc, char* argv[]) {
    qputenv("QTWEBENGINE_CHROMIUM_FLAGS", "--enable-webgl --ignore-gpu-blocklist");

    QApplication app(argc, argv);
    app.setApplicationName("galaxy-wallpaper");

    QString webDir = QCoreApplication::applicationDirPath() + "/../../web";
    if (!QDir(webDir).exists()) {
        webDir = QDir::currentPath() + "/web";
    }
    if (argc > 1 && QDir(QString::fromLocal8Bit(argv[1])).exists()) {
        webDir = QString::fromLocal8Bit(argv[1]);
    }

    LocalStaticServer server(QFileInfo(webDir).canonicalFilePath());
    if (!server.listen(QHostAddress::LocalHost, 0)) {
        return 1;
    }

    auto* view = new QWebEngineView();
    view->setAttribute(Qt::WA_TranslucentBackground, false);
    view->settings()->setAttribute(QWebEngineSettings::WebGLEnabled, true);
    view->settings()->setAttribute(QWebEngineSettings::Accelerated2dCanvasEnabled, true);
    view->setContextMenuPolicy(Qt::NoContextMenu);

    view->createWinId();
    if (QWindow* win = view->windowHandle()) {
        if (auto* layerWin = LayerShellQt::Window::get(win)) {
            layerWin->setLayer(LayerShellQt::Window::LayerBackground);
            const auto anchors = LayerShellQt::Window::Anchors(LayerShellQt::Window::AnchorTop)
                | LayerShellQt::Window::AnchorBottom
                | LayerShellQt::Window::AnchorLeft
                | LayerShellQt::Window::AnchorRight;
            layerWin->setAnchors(anchors);
            layerWin->setExclusiveZone(-1);
            layerWin->setKeyboardInteractivity(LayerShellQt::Window::KeyboardInteractivityNone);
            layerWin->setScope("galaxy-wallpaper");
        }
    }

    const QUrl url(QStringLiteral("http://127.0.0.1:%1/?mode=wallpaper").arg(server.serverPort()));
    view->load(url);
    view->showFullScreen();

    return app.exec();
}
