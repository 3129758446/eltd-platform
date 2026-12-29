// 封装受保护文件的元数据、下载和多业务上传表单。
import { eltdApi } from './index';

// 文件 ID 用于绑定和下载，原始名称用于展示。
export type FileInfo = { id: string; originalName: string };
type UploadPurpose = 'COURSE_RESOURCE' | 'PRACTICE_ATTACHMENT' | 'EMPLOYEE_IMPORT';
// 上传或元数据读取成功返回文件用途、大小和可用状态。
type FileMetadata = FileInfo & {
  mime: string; sizeBytes: number; purpose: UploadPurpose | 'RESULT_EXPORT' | 'ERROR_REPORT'; status: 'AVAILABLE';
};

// 按上传接口契约提交用途和文件，具体格式及权限由服务端按用途校验。
function buildFileUpload(file: File, purpose: UploadPurpose) {
  const data = new FormData();
  data.append('purpose', purpose);
  data.append('file', file);
  return { url: '/api/v1/files', method: 'POST', data };
}

// 将已鉴权下载的 Blob 保存到本地，并在浏览器读取后释放临时 URL。
export function saveDownloadedFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const filesApi = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  // POST /api/v1/files，上传单个文件并返回可供业务绑定的文件 ID。
  uploadFile: builder.mutation<FileMetadata, { file: File; purpose: UploadPurpose }>({
    query: ({ file, purpose }) => buildFileUpload(file, purpose),
  }),
  // GET /api/v1/files/:id，返回调用者有权查看的文件元数据。
  fileMetadata: builder.query<FileMetadata, string>({
    query: (id) => ({ url: '/api/v1/files/' + id }),
  }),
  // GET /api/v1/files/:id/download。每次下载均经服务端鉴权，Blob 不进入 Redux 缓存。
  downloadFile: builder.mutation<null, { id: string; filename: string }>({
    async queryFn({ id, filename }, _api, _extra, request) {
      const result = await request({ url: '/api/v1/files/' + id + '/download', responseType: 'blob' });
      if (result.error) return { error: result.error };
      saveDownloadedFile(result.data as Blob, filename);
      return { data: null };
    },
  }),
}) });

export const { useUploadFileMutation, useFileMetadataQuery, useDownloadFileMutation } = filesApi;
