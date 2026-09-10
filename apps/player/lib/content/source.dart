// 内容源双模式(ADR-034):
//  · AwpkgSource(release):.app/Contents/Resources/content 内嵌包——bundle 里
//    awpkg://{key} 经 manifest.files 映射为本地文件路径,零网络零解压。
//  · DevAssetSource(dev,flutter run):assets/bundle.json + 线上媒体(/api/files
//    相对路径拼 origin);拍视频先下载到本地再播(模拟器流式伪 EOF 的正解,
//    亦即 awpkg 离线形态,见 pitfalls P-51)。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';

const kOrigin = String.fromEnvironment(
  'AW_ORIGIN',
  defaultValue: 'https://actiwave.ai',
);

abstract class ContentSource {
  /// bundle.json 原文(未重写;dev 模式完成视频本地化后返回)
  Future<String> loadBundle();
  /// bundle 内媒体 URL → 可播目标(http URL 或本地文件绝对路径)
  String resolve(String? url);
  String get describe;
}

/// 启动探测:内嵌 content 目录存在 → 离线模式;否则 dev asset 模式
Future<ContentSource> openContentSource() async {
  // Platform.resolvedExecutable = .../XXX.app/Contents/MacOS/awplayer
  final resources = File(Platform.resolvedExecutable).parent.parent.path;
  final contentDir = '$resources/Resources/content';
  if (await File('$contentDir/manifest.json').exists()) {
    return AwpkgSource(contentDir);
  }
  return DevAssetSource();
}

// ---------------- release:内嵌 awpkg 内容目录 ----------------

class AwpkgSource implements ContentSource {
  AwpkgSource(this.dir);
  final String dir;
  late final Map<String, String> _keyToPath = _loadKeyMap();
  Map<String, dynamic>? _manifest;

  Map<String, String> _loadKeyMap() {
    final m = _readManifest();
    final map = <String, String>{};
    for (final f in (m['files'] as List).cast<Map<String, dynamic>>()) {
      map[f['key'] as String] = '$dir/${f['path'] as String}';
    }
    return map;
  }

  Map<String, dynamic> _readManifest() {
    if (_manifest != null) return _manifest!;
    _manifest = jsonDecode(File('$dir/manifest.json').readAsStringSync())
        as Map<String, dynamic>;
    return _manifest!;
  }

  @override
  Future<String> loadBundle() async => File('$dir/bundle.json').readAsString();

  @override
  String resolve(String? url) {
    if (url == null || url.isEmpty) return '';
    const prefix = 'awpkg://';
    if (url.startsWith(prefix)) {
      final key = url.substring(prefix.length);
      final path = _keyToPath[key];
      if (path == null) {
        debugPrint('[content] ⚠️ manifest 缺少 key: $key');
        return '';
      }
      return path;
    }
    return url; // 外链原样
  }

  @override
  String get describe =>
      'awpkg v${_readManifest()['schemaVersion']} · ${_keyToPath.length} 文件 · ${_readManifest()['title']}';
}

// ---------------- dev:assets bundle + 线上媒体(视频本地化) ----------------

class DevAssetSource implements ContentSource {
  final Map<String, String> _localized = {}; // 原始 url → 本地文件路径

  @override
  Future<String> loadBundle() async {
    final raw = await rootBundle.loadString('assets/bundle.json');
    return _localizeVideos(raw);
  }

  /// 全部拍视频下载到应用支持目录后重写 URL:模拟器 https 流式播放有伪 EOF
  /// 问题,本地文件最稳,也最贴近正式产品的离线形态(P-51)。
  Future<String> _localizeVideos(String bundleJson) async {
    final b = jsonDecode(bundleJson) as Map<String, dynamic>;
    final dir = await getApplicationSupportDirectory();
    final vdir = Directory('${dir.path}/dev-videos');
    await vdir.create(recursive: true);
    final urls = <String>{};
    for (final shot in (b['shots'] as Map<String, dynamic>).values) {
      for (final beat in (shot['beats'] as List).cast<Map<String, dynamic>>()) {
        final v = beat['videoUrl'];
        if (v is String && v.isNotEmpty) urls.add(v);
      }
    }
    final client = http.Client();
    try {
      var i = 0;
      for (final u in urls) {
        i++;
        final ext = u.substring(u.lastIndexOf('.'));
        final f = File('${vdir.path}/v${u.hashCode.abs()}$ext');
        if (!await f.exists() || (await f.length()) == 0) {
          final sw = Stopwatch()..start();
          final r = await client
              .get(Uri.parse(abs(u)))
              .timeout(const Duration(minutes: 5));
          await f.writeAsBytes(r.bodyBytes);
          debugPrint('[dl] $i/${urls.length} '
              '${(r.bodyBytes.length / 1048576).toStringAsFixed(1)}MB in ${sw.elapsedMilliseconds}ms');
        }
        _localized[u] = f.path;
      }
    } finally {
      client.close();
    }
    for (final shot in (b['shots'] as Map<String, dynamic>).values) {
      for (final beat in (shot['beats'] as List).cast<Map<String, dynamic>>()) {
        final v = beat['videoUrl'];
        if (v is String && _localized.containsKey(v)) {
          beat['videoUrl'] = _localized[v];
        }
      }
    }
    return jsonEncode(b);
  }

  @override
  String resolve(String? url) {
    if (url == null || url.isEmpty) return '';
    final local = _localized[url];
    if (local != null) return local;
    return abs(url);
  }

  @override
  String get describe => 'dev · origin=$kOrigin · ${_localized.length} 个视频已本地化';
}

String abs(String url) {
  if (url.startsWith('http') || url.startsWith('/')) return url; // 本地绝对路径原样
  return '$kOrigin$url';
}
