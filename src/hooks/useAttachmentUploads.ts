import { useEffect, useRef, useState } from 'react';
import { createAttachmentTransfer } from '../utils/attachmentTransfer';
import { AttachmentUploadController, type AttachmentUploadState } from '../utils/attachmentUploadController';

export function useAttachmentUploads() {
  const [states, setStates] = useState<Record<string, AttachmentUploadState>>({});
  const controllerRef = useRef<AttachmentUploadController>();
  if (!controllerRef.current) {
    controllerRef.current = new AttachmentUploadController(createAttachmentTransfer, setStates);
  }
  const controller = controllerRef.current;
  useEffect(() => () => controller.dispose(), [controller]);
  const values = Object.values(states);
  return {
    states,
    start: controller.start,
    retry: controller.retry,
    clear: controller.clear,
    isBusy: values.some(({ status }) => status === 'reading' || status === 'uploading' || status === 'saving'),
    hasPending: values.some(({ status }) => status !== 'completed'),
  };
}
