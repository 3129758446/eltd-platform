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
import { COURSE_MANAGE_PERMISSION } from './course-files';
import { EltdFileService, maxUploadBytes, UploadedAttachment } from './file.service';

class CourseFileUploadDto {
  @IsIn(['COURSE_RESOURCE']) purpose!: 'COURSE_RESOURCE';
}

@Injectable()
export class CourseFileUploadGuard implements CanActivate {
  constructor(private readonly work: OrganizationTransactions) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    await this.work.run(request.get('authorization'), false, async (access) => {
      await access.scopes('resource:read');
      await access.requireAll(COURSE_MANAGE_PERMISSION);
    });
    return true;
  }
}

@Controller('api/v1/files')
@UsePipes(eltdValidation)
export class EltdFileController {
  constructor(private readonly files: EltdFileService) {}

  @Post()
  @UseGuards(CourseFileUploadGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { files: 1, fields: 1, fileSize: maxUploadBytes, fieldSize: 100 } }))
  async upload(@Req() request: Request, @Body() dto: CourseFileUploadDto, @UploadedFile() file?: UploadedAttachment) {
    return success(await this.files.upload(request.get('authorization'), file, dto.purpose));
  }

  @Get(':id')
  async metadata(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.files.metadata(auth, id));
  }

  @Get(':id/download')
  async download(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Res({ passthrough: true }) response: Response) {
    const file = await this.files.download(auth, id);
    response.attachment(file.originalName);
    response.type('application/octet-stream').set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.bytes);
  }
}
