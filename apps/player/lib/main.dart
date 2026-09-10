// 凌波 ActiWave · 互动影游播放器(独立壳,ADR-035)。
// 引擎=runtime-core 单文件产物(TS 单源经 flutter_js,不重写);视频=media_kit
// 双缓冲;内容=内嵌 awpkg(release)/dev asset 两模式(lib/content/source.dart)。
// 播放状态机语义对齐 web 端 runtime-react player:视频拍播完自动推进、
// 选择卡永远等玩家、空 commands 视为引擎 no-op 保持现画面。
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:media_kit/media_kit.dart';

import 'content/source.dart';
import 'engine/bridge.dart';
import 'player/dual_buffer.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  MediaKit.ensureInitialized();
  runApp(const AwplayerApp());
}

class AwplayerApp extends StatelessWidget {
  const AwplayerApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '凌波 ActiWave',
      theme: ThemeData.dark(useMaterial3: true),
      home: const PlayerHome(),
    );
  }
}

class PlayerHome extends StatefulWidget {
  const PlayerHome({super.key});

  @override
  State<PlayerHome> createState() => _PlayerHomeState();
}

class _PlayerHomeState extends State<PlayerHome> {
  final EngineBridge _engine = EngineBridge();
  ContentSource? _content;
  StepResult? _step;
  bool _booting = true;
  String? _error;
  Map<String, dynamic>? _peek; // 下一拍(预载源)
  int _beatCount = 0;
  int _advanceSeq = 0; // 拍推进计时序号(每次新拍+1,旧计时自然失效)

  @override
  void initState() {
    super.initState();
    _boot();
  }

  Future<void> _boot() async {
    try {
      final content = await openContentSource();
      await _engine.boot(content);
      if (!mounted) return;
      setState(() {
        _content = content;
        _apply(_engine.send({'type': 'START'}));
      });
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _booting = false);
    }
  }

  void _apply(StepResult r) {
    if (r.commands.isEmpty && _step != null) return; // 引擎 no-op(非法事件):保持现画面
    _step = r;
    if (r.phase == 'beat') {
      _beatCount++;
      _scheduleBeatAdvance(r); // 视频拍 120ms 淡入间隙衔接(播完回调兜底);图文拍 durationMs 推进
    }
    _peek = _engine.peek();
  }

  /// 拍推进计时(对齐 web player.tsx:344-351):视频拍靠 onEnded,留淡入间隙;
  /// 图文拍按 durationMs(默认 3s,上限 8s)推进。序号化防旧计时误触发新拍。
  void _scheduleBeatAdvance(StepResult r) {
    final cmd = r.commands.where((c) => c['type'] == 'RENDER_BEAT').toList();
    if (cmd.isEmpty) return;
    final hasVideo = (cmd.first['videoUrl'] as String?)?.isNotEmpty ?? false;
    final seq = ++_advanceSeq;
    if (hasVideo) return; // 视频拍:推进靠 DualBufferVideo 的播完回调,这里不排计时
    final durationMs = (cmd.first['durationMs'] as num?)?.toInt() ?? 3000;
    final waitMs = durationMs.clamp(0, 8000);
    Future.delayed(Duration(milliseconds: waitMs), () {
      if (mounted && _advanceSeq == seq && _step?.phase == 'beat') {
        _send({'type': 'ADVANCE'});
      }
    });
  }

  void _send(Map<String, dynamic> event) {
    setState(() => _apply(_engine.send(event)));
  }

  Map<String, dynamic>? get _beatCmd {
    final cmd = _step?.commands.where((c) => c['type'] == 'RENDER_BEAT').toList();
    return (cmd == null || cmd.isEmpty) ? null : cmd.first;
  }

  @override
  Widget build(BuildContext context) {
    if (_booting) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (_error != null) {
      return Scaffold(
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('启动失败: $_error',
                    style: const TextStyle(color: Colors.redAccent)),
                if (_content == null)
                  const Padding(
                    padding: EdgeInsets.only(top: 12),
                    child: Text(
                      'dev 模式需要 assets/bundle.json 与 engine.js\n'
                      '(engine: pnpm --filter @actiwave/builder build:engine)',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: Colors.white54, fontSize: 12),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
    }
    if (_step == null) return const Scaffold();
    switch (_step!.phase) {
      case 'select_storyline':
        return _selectScreen();
      case 'ended':
        return _endScreen();
      default:
        return _playScreen();
    }
  }

  // 选角屏(候选卡:头像 + 名字 + 简介)
  Widget _selectScreen() {
    final cmd = _step!.commands.firstWhere(
      (c) => c['type'] == 'SELECT_STORYLINE',
      orElse: () => const <String, dynamic>{},
    );
    final candidates = (cmd['candidates'] as List).cast<Map<String, dynamic>>();
    return Scaffold(
      backgroundColor: Colors.black,
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(cmd['prompt'] ?? '选择你的视角',
                style: const TextStyle(fontSize: 18)),
            const SizedBox(height: 24),
            for (final c in candidates)
              Padding(
                padding: const EdgeInsets.all(8),
                child: FilledButton.tonal(
                  // 事件字段是 storylineId(引擎 SelectCandidateView 契约,非候选 id)
                  onPressed: () =>
                      _send({'type': 'SELECT_STORYLINE', 'storylineId': c['storylineId']}),
                  child: Column(
                    children: [
                      if (c['portraitUrl'] != null)
                        ContentImage(
                          content: _content!,
                          url: c['portraitUrl'] as String,
                          width: 140,
                          height: 140,
                        ),
                      const SizedBox(height: 6),
                      Text(c['name'] as String, style: const TextStyle(fontSize: 16)),
                      if (c['intro'] != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(c['intro'] as String,
                              style: const TextStyle(fontSize: 12, color: Colors.white70)),
                        ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  // 拍播放屏:视频双缓冲 + 拍文本 + 选择卡
  Widget _playScreen() {
    final beat = _beatCmd;
    final choicesCmd = _step!.commands.where((c) => c['type'] == 'SHOW_CHOICES').toList();
    final choices = choicesCmd.isEmpty ? null : choicesCmd.first;
    final videoUrl = beat?['videoUrl'] as String?;
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        fit: StackFit.expand,
        children: [
          DualBufferVideo(
            content: _content!,
            beatVideoUrl: videoUrl,
            preloadUrl: _peek?['videoUrl'] as String?,
            onVideoDone: () {
              // 视频拍播完自动推进(自动连播核心语义);选择卡永远等玩家
              Future.delayed(const Duration(milliseconds: 120), () {
                if (mounted && _step?.phase == 'beat') _send({'type': 'ADVANCE'});
              });
            },
          ),
          // 图文拍背景兜底(无视频时)
          if (videoUrl == null && beat != null && beat['bgUrl'] != null)
            Positioned.fill(
              child: ContentImage(
                content: _content!,
                url: beat['bgUrl'] as String,
                fit: BoxFit.cover,
              ),
            ),
          // 拍文本(底部;对白字段是 text,非 line)
          if (beat != null)
            Align(
              alignment: Alignment.bottomLeft,
              child: Container(
                margin: const EdgeInsets.fromLTRB(24, 0, 24, 120),
                padding: const EdgeInsets.all(16),
                constraints: const BoxConstraints(maxWidth: 560),
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.55),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(beat['narration'] ?? '',
                        style: const TextStyle(fontSize: 15, height: 1.5)),
                    for (final d in (beat['dialogue'] as List? ?? []))
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: Text(
                          '${d['speaker']}: ${d['text']}',
                          style: const TextStyle(fontSize: 14, color: Colors.white70),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          // 选择卡(右下角;视频层停帧保留画面)
          if (choices != null)
            Align(
              alignment: Alignment.bottomRight,
              child: Container(
                margin: const EdgeInsets.all(24),
                padding: const EdgeInsets.all(14),
                width: 360,
                decoration: BoxDecoration(
                  color: const Color(0xEE101820),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: const Color(0xFF3D7EA6)),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(choices['narration'] ?? '',
                        style: const TextStyle(fontSize: 13, height: 1.4)),
                    const SizedBox(height: 10),
                    for (final o in (choices['options'] as List).cast<Map<String, dynamic>>())
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: OutlinedButton(
                          style: OutlinedButton.styleFrom(
                            alignment: Alignment.centerLeft,
                            foregroundColor: Colors.white,
                            side: const BorderSide(color: Color(0xFF3D7EA6)),
                          ),
                          onPressed: () =>
                              _send({'type': 'SELECT_OPTION', 'optionId': o['id']}),
                          child: Text('▸ ${o['label']}',
                              style: const TextStyle(fontSize: 13)),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          // 调试 HUD 仅 dev 模式显示(release 内嵌包不露工程细节)
          if (_content is DevAssetSource)
            Positioned(
              top: 8,
              right: 12,
              child: Text(
                'beats $_beatCount · ${_engine.stats}',
                style: const TextStyle(fontSize: 11, color: Colors.white38),
              ),
            ),
        ],
      ),
    );
  }

  Widget _endScreen() {
    final cmd = _step!.commands.firstWhere(
      (c) => c['type'] == 'END',
      orElse: () => const <String, dynamic>{},
    );
    return Scaffold(
      backgroundColor: Colors.black,
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text('结局 · ${cmd['title'] ?? cmd['endingShot']}',
                style: const TextStyle(fontSize: 22)),
            const SizedBox(height: 24),
            FilledButton(
              onPressed: () => _send({'type': 'START'}),
              child: const Text('重新开始'),
            ),
          ],
        ),
      ),
    );
  }
}

/// 内容感知图片:resolve 后 http 走网络、本地路径走文件
class ContentImage extends StatelessWidget {
  const ContentImage({
    super.key,
    required this.content,
    required this.url,
    this.width,
    this.height,
    this.fit,
  });
  final ContentSource content;
  final String url;
  final double? width;
  final double? height;
  final BoxFit? fit;

  @override
  Widget build(BuildContext context) {
    final resolved = content.resolve(url);
    final isRemote = resolved.startsWith('http');
    return isRemote
        ? Image.network(
            resolved,
            width: width,
            height: height,
            fit: fit,
            errorBuilder: (_, _, _) => SizedBox(width: width, height: height ?? 60),
          )
        : Image.file(
            File(resolved),
            width: width,
            height: height,
            fit: fit,
            errorBuilder: (_, _, _) => SizedBox(width: width, height: height ?? 60),
          );
  }
}
