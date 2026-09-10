// 视频双缓冲层:A/B 槽常挂,同一时刻单实例播放,旧槽暂停停帧保留画面,
// AnimatedOpacity 交叉淡化换拍——语义对齐 web 播放器(runtime-react player.tsx)。
// 坑(P-51):翻槽直接 open(play:true) 重开,不信任预载槽半就绪态(open(play:false)
// 未完成时 play() 会被 media_kit 吞掉);Android 模拟器需 mediacodec_embed 绕开 GL。
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';

import '../content/source.dart';

class _VideoSlot {
  _VideoSlot(this.index)
      : player = Player(
          configuration: PlayerConfiguration(logLevel: MPVLogLevel.warn),
        ) {
    controller = VideoController(
      player,
      configuration: VideoControllerConfiguration(
        // Android 模拟器无原生 EGL,vo=gpu 初始化失败:
        // MediaCodec 直渲 Surface 绕开 GL;其余平台走默认
        vo: Platform.isAndroid ? 'mediacodec_embed' : null,
        hwdec: Platform.isAndroid ? 'mediacodec' : null,
      ),
    );
  }
  final int index;
  late final Player player;
  late final VideoController controller;
  String? url; // 槽持有的拍 url(原始;匹配语义稳定,P-50 教训)
}

class DualBufferVideo extends StatefulWidget {
  const DualBufferVideo({
    super.key,
    required this.content,
    required this.beatVideoUrl, // 当前拍视频(原始 url);空=图文拍,槽保留画面
    required this.preloadUrl, // peek 到的下一拍(可空)
    required this.onVideoDone, // 当前拍视频播完(或无视频)回调一次
  });
  final ContentSource content;
  final String? beatVideoUrl;
  final String? preloadUrl;
  final VoidCallback onVideoDone;

  @override
  State<DualBufferVideo> createState() => _DualBufferVideoState();
}

class _DualBufferVideoState extends State<DualBufferVideo> {
  final List<_VideoSlot> _slots = [_VideoSlot(0), _VideoSlot(1)];
  int _active = 0;
  String? _doneFor; // videoDone 锚定到拍 url,只回调一次

  @override
  void initState() {
    super.initState();
    for (final s in _slots) {
      s.player.stream.completed.listen((completed) {
        debugPrint('[video${s.index}] completed=$completed');
        if (s.url == widget.beatVideoUrl && s.index == _active && _doneFor != s.url) {
          _fireDone();
        }
      });
      s.player.stream.error.listen((e) => debugPrint('[video${s.index}] ERROR: $e'));
    }
    _schedule(widget.beatVideoUrl, widget.preloadUrl);
  }

  @override
  void didUpdateWidget(covariant DualBufferVideo old) {
    super.didUpdateWidget(old);
    if (old.beatVideoUrl != widget.beatVideoUrl || old.preloadUrl != widget.preloadUrl) {
      _schedule(widget.beatVideoUrl, widget.preloadUrl);
    }
  }

  void _fireDone() {
    if (_doneFor == widget.beatVideoUrl) return;
    _doneFor = widget.beatVideoUrl;
    widget.onVideoDone();
  }

  /// 换拍调度:新拍槽 open(play:true) 直接重开 + 交叉淡化;旧槽暂停停帧。
  /// 图文拍(无视频):web 端靠 durationMs 计时兜底推进——视频层的「播完回调」
  /// 不存在,由上层(main.dart)按拍 durationMs 定时发 ADVANCE,语义对齐。
  Future<void> _schedule(String? beatUrl, String? preloadUrl) async {
    if (beatUrl == null || beatUrl.isEmpty) {
      _fireDone(); // 图文拍无视频,直接放行(推进计时在上层)
      return;
    }
    final activeSlot = _slots[_active];
    if (activeSlot.url == beatUrl) {
      if (!activeSlot.player.state.playing) {
        await activeSlot.player.play(); // 同拍重渲染:续播(如从选择卡回来)
      }
    } else {
      final other = _slots[_active == 0 ? 1 : 0];
      _doneFor = null;
      await other.player.open(Media(widget.content.resolve(beatUrl)), play: true);
      other.url = beatUrl;
      if (mounted) setState(() => _active = other.index);
      await activeSlot.player.pause();
    }
    // 预载下一拍到非活跃槽(同 url 幂等跳过)
    if (preloadUrl != null && preloadUrl.isNotEmpty) {
      final inactive = _slots[_active == 0 ? 1 : 0];
      if (inactive.url != preloadUrl) {
        await inactive.player.open(Media(widget.content.resolve(preloadUrl)), play: false);
        inactive.url = preloadUrl;
      }
    }
  }

  @override
  void dispose() {
    for (final s in _slots) {
      s.player.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        for (final s in _slots)
          AnimatedOpacity(
            opacity: s.index == _active ? 1.0 : 0.0,
            duration: const Duration(milliseconds: 300),
            child: IgnorePointer(
              child: RepaintBoundary(child: Video(controller: s.controller)),
            ),
          ),
      ],
    );
  }
}
