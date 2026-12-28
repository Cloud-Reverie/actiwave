# 工具箱服务(ADR-070):不走 CI 打包上传,服务器按 VERSION 只在版本变化时就地构建一次
# 听写(ADR-101)的模型:SenseVoice Small(阿里 FunASR 模型开源协议 1.1,可商用,须保留模型名与来源)的 int8 版
FROM node:22-bookworm-slim AS speech
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl bzip2 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
ARG MODEL=sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17
RUN curl -fsSL --retry 3 -o model.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$MODEL.tar.bz2" \
  && echo "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e  model.tar.bz2" | sha256sum -c - \
  && mkdir /speech-model && tar xjf model.tar.bz2 --strip-components=1 -C /speech-model "$MODEL/model.int8.onnx" "$MODEL/tokens.txt" "$MODEL/LICENSE" "$MODEL/README.md"
RUN npm install --no-save --no-audit --no-fund sherpa-onnx-node@2.0.4

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=speech /speech-model /opt/speech-model
COPY --from=speech /build/node_modules ./node_modules
COPY server.mjs speech.mjs ./
USER nobody
ENV STORAGE_DIR=/storage PORT=8090 SPEECH_MODEL_DIR=/opt/speech-model
EXPOSE 8090
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.mjs"]
