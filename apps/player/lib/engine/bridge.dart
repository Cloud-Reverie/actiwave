// 引擎桥:flutter_js 跑 runtime-core 单文件产物(engine.js,builder 统一打包),
// JS 侧常驻引擎与 state, Dart 只发 EngineEvent 收 EngineCommand(JSON 过桥)。
// 坑(P-51):结果取 .stringResult(非 .string);入参兼容对象与 JSON 字符串。
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter_js/flutter_js.dart';

import '../content/source.dart';

class StepResult {
  final Map<String, dynamic> state;
  final List<Map<String, dynamic>> commands;
  StepResult(this.state, this.commands);
  String get phase => state['phase'] as String;
}

class EngineBridge {
  late final JavascriptRuntime _rt;
  int _calls = 0;

  /// [content] 决定 bundle 来源(dev 线上/内置 awpkg);engine.js 恒为 flutter asset
  Future<void> boot(ContentSource content) async {
    _rt = getJavascriptRuntime(xhr: false);
    final engineSrc = await rootBundle.loadString('assets/engine/engine.js');
    final r1 = _rt.evaluate(engineSrc);
    if (r1.isError) {
      throw StateError('引擎加载失败: ${r1.stringResult}');
    }
    final bundleJson = await content.loadBundle();
    final r2 = _rt.evaluate('__aw.init(${jsonEncode(bundleJson)})');
    if (r2.isError) {
      throw StateError('内容包初始化失败: ${r2.stringResult}');
    }
    debugPrint('[engine] boot ok · ${content.describe}');
  }

  StepResult _decode(String raw) {
    final m = jsonDecode(raw) as Map<String, dynamic>;
    return StepResult(
      m['state'] as Map<String, dynamic>,
      (m['commands'] as List).cast<Map<String, dynamic>>(),
    );
  }

  StepResult send(Map<String, dynamic> event) {
    _calls++;
    return _decode(_rt.evaluate('__aw.send(${jsonEncode(event)})').stringResult);
  }

  /// 引擎纯读预取下一拍(对齐 web 播放器 peekNextBeat 预载)
  Map<String, dynamic>? peek() {
    final v = jsonDecode(_rt.evaluate('__aw.peek()').stringResult);
    return v == null ? null : v as Map<String, dynamic>;
  }

  String get stats => 'engine calls: $_calls';
}
