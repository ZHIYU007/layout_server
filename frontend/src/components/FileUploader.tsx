import { InboxOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Upload } from 'antd';
import { useState } from 'react';
import { fileApi } from '../api';
import { errorMessage } from '../api/client';
import type { FileCategory, FileItem } from '../types';

interface Props {
  orderId: number;
  category: FileCategory;
  stageSeq?: number;
  /** 只显示按钮，不显示拖拽区域 */
  compact?: boolean;
  /** 允许的文件类型，如 image/* */
  accept?: string;
  hint?: string;
  buttonText?: string;
  onUploaded: () => void;
  /** 需要拿到上传结果时用，比如把附件编号随表单一起提交 */
  onUploadedFiles?: (files: FileItem[]) => void;
}

/** 上传文件。每次请求只传一个文件，这样单个文件失败不影响其他文件 */
export default function FileUploader({
  orderId,
  category,
  stageSeq,
  compact,
  accept,
  hint,
  buttonText,
  onUploaded,
  onUploadedFiles,
}: Props) {
  const { message } = App.useApp();
  const [pending, setPending] = useState(0);

  const uploadOne = async (file: File) => {
    setPending((count) => count + 1);
    try {
      const result = await fileApi.upload(orderId, { category, stageSeq, files: [file] });
      message.success(`已上传「${file.name}」`);
      onUploadedFiles?.(result.files);
      onUploaded();
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setPending((count) => count - 1);
    }
  };

  const beforeUpload = (file: File) => {
    void uploadOne(file);
    // 文件不进 Ant Design 自带的列表，由调用方刷新后展示
    return Upload.LIST_IGNORE;
  };

  if (compact) {
    return (
      <Upload multiple showUploadList={false} accept={accept} beforeUpload={beforeUpload}>
        <Button icon={<UploadOutlined />} loading={pending > 0}>
          {buttonText ?? '上传文件'}
        </Button>
      </Upload>
    );
  }

  return (
    <Upload.Dragger multiple showUploadList={false} accept={accept} beforeUpload={beforeUpload}>
      <p className="ant-upload-drag-icon">
        <InboxOutlined />
      </p>
      <p className="ant-upload-text">点击或拖拽文件到这里上传</p>
      <p className="ant-upload-hint">{hint ?? '同名文件再次上传会成为新版本，旧版本保留'}</p>
    </Upload.Dragger>
  );
}
