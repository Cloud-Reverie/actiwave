/** 降级记录的通用形状(视频/图片共用;worker 写入任务 provenance,详情可见实际适配) */
export interface Degradation {
  field: string;
  from: string;
  to: string;
}
