import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class InitiateUploadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  originalFilename: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  mimeType: string;

  @IsInt()
  @Min(1)
  sizeBytes: number;
}
