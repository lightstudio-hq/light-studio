declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  export type EmbindString = ArrayBuffer | Uint8Array | Uint8ClampedArray | Int8Array | string;

  export interface HeifEnumValue<T extends number = number> {
    readonly value: T;
  }

  export type HeifErrorCode = HeifEnumValue<number>;
  export type HeifSuberrorCode = HeifEnumValue<number>;
  export type HeifColorspace = HeifEnumValue<number>;
  export type HeifChroma = HeifEnumValue<number>;
  export type HeifChannel = HeifEnumValue<number>;
  export type HeifFiletypeResult = HeifEnumValue<number>;

  export interface HeifError {
    readonly code: HeifErrorCode;
    readonly subcode: HeifSuberrorCode;
    readonly message: EmbindString;
  }

  export interface HeifEmbindHandleInner {
    readonly ptr?: number;
  }

  export interface HeifContext {
    delete(): void;
    readonly $$?: HeifEmbindHandleInner;
  }

  export interface HeifImageHandle {
    delete(): void;
    readonly $$?: HeifEmbindHandleInner;
  }

  export interface HeifImage {
    delete(): void;
  }

  export interface HeifDecodedChannel {
    readonly id: HeifChannel;
    readonly width: number;
    readonly height: number;
    readonly stride: number;
    readonly data: Uint8Array;
  }

  export interface HeifDecodedImage {
    readonly image: HeifImage;
    readonly width: number;
    readonly height: number;
    readonly chroma: HeifChroma;
    readonly colorspace: HeifColorspace;
    readonly channels: readonly HeifDecodedChannel[];
  }

  export interface HeifErrorCodeMap {
    readonly heif_error_Ok: HeifEnumValue<0>;
    readonly heif_error_Input_does_not_exist: HeifEnumValue<1>;
    readonly heif_error_Invalid_input: HeifEnumValue<2>;
    readonly heif_error_Unsupported_filetype: HeifEnumValue<3>;
    readonly heif_error_Unsupported_feature: HeifEnumValue<4>;
    readonly heif_error_Usage_error: HeifEnumValue<5>;
    readonly heif_error_Memory_allocation_error: HeifEnumValue<6>;
    readonly heif_error_Decoder_plugin_error: HeifEnumValue<7>;
    readonly heif_error_Encoder_plugin_error: HeifEnumValue<8>;
    readonly heif_error_Encoding_error: HeifEnumValue<9>;
    readonly heif_error_Color_profile_does_not_exist: HeifEnumValue<10>;
    readonly heif_error_Plugin_loading_error: HeifEnumValue<11>;
    readonly heif_error_Canceled: HeifEnumValue<12>;
    readonly heif_error_End_of_sequence: HeifEnumValue<13>;
  }

  export interface HeifColorspaceMap {
    readonly heif_colorspace_undefined: HeifEnumValue<99>;
    readonly heif_colorspace_YCbCr: HeifEnumValue<0>;
    readonly heif_colorspace_RGB: HeifEnumValue<1>;
    readonly heif_colorspace_monochrome: HeifEnumValue<2>;
    readonly heif_colorspace_custom: HeifEnumValue<3>;
    readonly heif_colorspace_nonvisual: HeifEnumValue<3>;
    readonly heif_colorspace_filter_array: HeifEnumValue<4>;
  }

  export interface HeifChromaMap {
    readonly heif_chroma_undefined: HeifEnumValue<99>;
    readonly heif_chroma_monochrome: HeifEnumValue<0>;
    readonly heif_chroma_420: HeifEnumValue<1>;
    readonly heif_chroma_422: HeifEnumValue<2>;
    readonly heif_chroma_444: HeifEnumValue<3>;
    readonly heif_chroma_interleaved_RGB: HeifEnumValue<10>;
    readonly heif_chroma_interleaved_RGBA: HeifEnumValue<11>;
    readonly heif_chroma_interleaved_RRGGBB_BE: HeifEnumValue<12>;
    readonly heif_chroma_interleaved_RRGGBBAA_BE: HeifEnumValue<13>;
    readonly heif_chroma_interleaved_RRGGBB_LE: HeifEnumValue<14>;
    readonly heif_chroma_interleaved_RRGGBBAA_LE: HeifEnumValue<15>;
  }

  export interface HeifChannelMap {
    readonly heif_channel_Y: HeifEnumValue<0>;
    readonly heif_channel_Cb: HeifEnumValue<1>;
    readonly heif_channel_Cr: HeifEnumValue<2>;
    readonly heif_channel_R: HeifEnumValue<3>;
    readonly heif_channel_G: HeifEnumValue<4>;
    readonly heif_channel_B: HeifEnumValue<5>;
    readonly heif_channel_Alpha: HeifEnumValue<6>;
    readonly heif_channel_interleaved: HeifEnumValue<10>;
    readonly heif_channel_filter_array: HeifEnumValue<11>;
    readonly heif_channel_depth: HeifEnumValue<12>;
    readonly heif_channel_disparity: HeifEnumValue<13>;
    readonly heif_channel_unknown: HeifEnumValue<65535>;
  }

  export interface LibheifModule {
    readonly HEAPU8?: Uint8Array;
    readonly HEAP32?: Int32Array;
    readonly heif_error_code: HeifErrorCodeMap;
    readonly heif_colorspace: HeifColorspaceMap;
    readonly heif_chroma: HeifChromaMap;
    readonly heif_channel: HeifChannelMap;
    readonly _malloc?: (size: number) => number;
    readonly _free?: (ptr: number) => void;
    heif_context_alloc(): HeifContext;
    heif_context_free(ctx: HeifContext): void;
    heif_context_read_from_memory(ctx: HeifContext, data: EmbindString): HeifError;
    heif_js_context_get_primary_image_handle(ctx: HeifContext): HeifImageHandle | HeifError;
    heif_image_handle_get_width(handle: HeifImageHandle): number;
    heif_image_handle_get_height(handle: HeifImageHandle): number;
    heif_image_handle_has_alpha_channel(handle: HeifImageHandle): number;
    heif_image_handle_release(handle: HeifImageHandle): void;
    heif_js_decode_image2(
      handle: HeifImageHandle,
      colorspace: HeifColorspace,
      chroma: HeifChroma,
    ): HeifDecodedImage | HeifError | Promise<HeifDecodedImage | HeifError>;
    heif_image_release(image: HeifImage): void;
    readonly heif_image_handle_get_number_of_metadata_blocks?: (
      handlePtr: number,
      typeFilterPtr: number,
    ) => number;
    readonly _heif_image_handle_get_number_of_metadata_blocks?: (
      handlePtr: number,
      typeFilterPtr: number,
    ) => number;
    readonly _heif_image_handle_get_color_profile_type?: (handlePtr: number) => number;
    readonly _heif_image_handle_get_raw_color_profile_size?: (handlePtr: number) => number;
    readonly _heif_image_handle_get_raw_color_profile?: (
      sretPtr: number,
      handlePtr: number,
      outDataPtr: number,
    ) => void;
    readonly _heif_context_get_primary_image_ID?: (
      sretPtr: number,
      ctxPtr: number,
      outIdPtr: number,
    ) => void;
    readonly _heif_item_get_item_type?: (ctxPtr: number, itemId: number) => number;
  }

  export default function libheifFactory(options?: Record<string, unknown>): LibheifModule;
}
