import { CloseOutlined, PictureOutlined } from '@ant-design/icons';
import { App, Button, Image, Input, Upload } from 'antd';
import dayjs from 'dayjs';
import { useRef, useState, type ClipboardEvent } from 'react';
import { fileApi } from '../api';
import { errorMessage } from '../api/client';
import { isImageFile } from '../format';
import type { FileCategory, FileItem } from '../types';

interface Props {
  orderId: number;
  stageSeq?: number;
  /** 附件类别：审核意见用 attachment，客户确认凭证用 evidence */
  category?: FileCategory;
  /** 表单项传进来的 id，转给输入框，标签才能对上 */
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
  files: FileItem[];
  onFilesChange: (files: FileItem[]) => void;
  placeholder?: string;
  rows?: number;
  /** 最多附件数；不填则不限 */
  maxFiles?: number;
}

/**
 * 意见输入框：除了打字，还可以直接粘贴截图（Ctrl+V）。
 * 粘贴的图片立即上传为附件，提交时由调用方把附件编号一起提交。
 */
export default function CommentInput({
  orderId,
  stageSeq,
  category = 'attachment',
  id,
  value,
  onChange,
  files,
  onFilesChange,
  placeholder,
  rows = 3,
  maxFiles,
}: Props) {
  const { message } = App.useApp();
  const [uploading, setUploading] = useState(false);
  // 连续粘贴时，后一次上传完成前要拿到前一次的结果
  const latest = useRef(files);
  latest.current = files;

  const uploadFiles = async (blobs: File[]) => {
    const allowed =
      maxFiles === undefined ? blobs : blobs.slice(0, Math.max(0, maxFiles - latest.current.length));
    if (allowed.length === 0) {
      message.warning(`最多只能添加 ${maxFiles} 个附件`);
      return;
    }
    setUploading(true);
    try {
      const result = await fileApi.upload(orderId, { category, stageSeq, files: allowed });
      const next = [...latest.current, ...result.files];
      latest.current = next;
      onFilesChange(next);
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (images.length === 0) return;

    // 不让浏览器把图片当文件塞进输入框
    event.preventDefault();
    const stamp = dayjs().format('YYYYMMDD-HHmmss');
    const named = images.map((file, index) => {
      const ext = file.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
      const suffix = images.length > 1 ? `-${index + 1}` : '';
      return new File([file], `截图-${stamp}${suffix}.${ext}`, { type: file.type });
    });
    void uploadFiles(named);
  };

  const remove = async (file: FileItem) => {
    const next = latest.current.filter((item) => item.id !== file.id);
    latest.current = next;
    onFilesChange(next);
    // 还没关联到任何记录的附件可以直接删掉
    if (
      file.submissionId === null &&
      file.findingId === null &&
      file.reviewId === null &&
      file.changeId === null
    ) {
      try {
        await fileApi.remove(file.id);
      } catch {
        // 删不掉也不影响当前操作，文件留在订单里
      }
    }
  };

  return (
    <div>
      <Input.TextArea
        id={id}
        rows={rows}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        onPaste={onPaste}
        placeholder={placeholder}
      />
      <div
        style={{
          marginTop: 8,
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        {files.map((file) => (
          <div
            key={file.id}
            style={{
              position: 'relative',
              border: '1px solid #d9d9d9',
              borderRadius: 4,
              padding: 4,
            }}
          >
            {isImageFile(file) ? (
              <Image
                src={fileApi.url(file.id, 'preview')}
                alt={file.originalName}
                width={72}
                height={72}
                style={{ objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <a
                href={fileApi.url(file.id, 'download')}
                style={{
                  display: 'block',
                  maxWidth: 160,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {file.originalName}
              </a>
            )}
            <Button
              type="text"
              size="small"
              danger
              icon={<CloseOutlined />}
              aria-label="移除附件"
              onClick={() => void remove(file)}
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                minWidth: 20,
                height: 20,
                padding: 0,
                background: 'rgba(255,255,255,0.85)',
              }}
            />
          </div>
        ))}
        <Upload
          showUploadList={false}
          accept="image/*"
          multiple
          beforeUpload={(file) => {
            void uploadFiles([file]);
            return Upload.LIST_IGNORE;
          }}
        >
          <Button size="small" icon={<PictureOutlined />} loading={uploading}>
            添加图片
          </Button>
        </Upload>
        <span style={{ color: '#999', fontSize: 12 }}>可直接粘贴截图（Ctrl+V）</span>
      </div>
    </div>
  );
}
