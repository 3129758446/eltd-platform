// 统一接收业务文件并提供受保护的元数据与下载入口。上传守卫先核对账号是否具备文件上传相关权限，Service 再按用途和资源关系检查。
import {
  Body, CanActivate, Controller, ExecutionContext, Get, Headers, Injectable, Param, Post, Req, Res,
  StreamableFile, UploadedFile, UseGuards, UseInterceptors, UsePipes,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request, Response } from 'express';
import { IsIn } from 'class-validator';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { EltdFileService, FileUploadPurpose, maxUploadBytes, UploadedAttachment } from './file.service';

// 限制上传用途为课程附件、实践附件或员工导入工作簿。
class CourseFileUploadDto {
  @IsIn(['COURSE_RESOURCE', 'PRACTICE_ATTACHMENT', 'EMPLOYEE_IMPORT']) purpose!: FileUploadPurpose;
}

@Injectable()
export class CourseFileUploadGuard implements CanActivate {
  constructor(private readonly work: OrganizationTransactions, private readonly files: EltdFileService) {}

  // 在读取上传表单之前检查调用者是否拥有至少一种允许的上传权限。
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    await this.work.run(request.get('authorization'), false, async (access) => {
      await this.files.authorizeUpload(access);
    });
    return true;
  }
}

@Controller('api/v1/files')
@UsePipes(eltdValidation)
export class EltdFileController {
  constructor(private readonly files: EltdFileService) {}

  // POST /api/v1/files。处理单文件表单，将文件和业务用途交给上传服务。
  @Post()
  @UseGuards(CourseFileUploadGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { files: 1, fields: 1, fileSize: maxUploadBytes, fieldSize: 100 } }))
  async upload(@Req() request: Request, @Body() dto: CourseFileUploadDto, @UploadedFile() file?: UploadedAttachment) {
    return success(await this.files.upload(request.get('authorization'), file, dto.purpose));
  }

  // GET /api/v1/files/:id。返回有权访问的文件名、大小、类型和用途。
  @Get(':id')
  async metadata(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.files.metadata(auth, id));
  }

  // GET /api/v1/files/:id/download。每次下载重新鉴权，按附件返回字节或文件流。
  @Get(':id/download')
  async download(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Res({ passthrough: true }) response: Response) {
    const file = await this.files.download(auth, id);
    response.attachment(file.originalName);
    response.type('application/octet-stream').set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return Buffer.isBuffer(file.bytes) ? new StreamableFile(file.bytes) : new StreamableFile(file.bytes);
  }
}
