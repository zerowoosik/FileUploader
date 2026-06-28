# Simple Filebox

Node.js 기본 모듈만 사용하는 간단한 파일 업로드/다운로드 페이지입니다.

## Docker Compose 실행

```sh
docker compose up --build
```

접속:

```text
http://localhost:3000
```

같은 네트워크의 모바일 기기에서는 PC의 내부 IP로 접속합니다.

```text
http://PC_IP:3000
```

예:

```text
http://192.168.0.10:3000
```

## 업로드 파일 저장 위치

기본 compose 설정은 현재 폴더의 `data` 폴더를 컨테이너의 `/data`에 마운트합니다.

업로드 파일은 그 안의 `uploads` 폴더에 저장됩니다. 업로드마다 날짜시간 폴더를 1뎁스로 만들고, 파일명은 원본 파일명을 유지합니다.

```text
./data/uploads/YYYY-MM-DD_HH-mm-ss/파일명
```

## 업로드 파일 전체 삭제

브라우저에서 아래 주소로 접속하면 `uploads` 폴더 안의 업로드 파일을 모두 삭제합니다.

```text
http://localhost:3000/deletes
```

## 원하는 폴더를 마운트하기

`docker-compose.yml`의 volumes 부분을 바꾸면 됩니다.

```yaml
volumes:
  - /내가/원하는/폴더:/data
```

그러면 실제 파일은 아래에 저장됩니다.

```text
/내가/원하는/폴더/uploads/YYYY-MM-DD_HH-mm-ss/파일명
```

## Docker 명령으로 직접 실행

```sh
docker build -t simple-filebox .
docker run --rm -p 3000:3000 -v /내가/원하는/폴더:/data simple-filebox
```

## Podman

```sh
podman build -t simple-filebox .
podman run --rm -p 3000:3000 -v /내가/원하는/폴더:/data simple-filebox
```

SELinux가 켜진 환경에서는 volume 뒤에 `:Z`가 필요할 수 있습니다.

```sh
podman run --rm -p 3000:3000 -v /내가/원하는/폴더:/data:Z simple-filebox
```

## 환경 변수

- `PORT`: 서버 포트, 기본값 `3000`
- `DATA_DIR`: 마운트된 데이터 폴더, 기본값 `/data`
- `MAX_UPLOAD_BYTES`: 최대 업로드 크기, 기본값 `104857600` bytes

## 주의

이 예시는 같은 네트워크 안에서 간단히 쓰는 용도입니다. 인터넷에 공개하려면 로그인, HTTPS, 삭제 권한, 파일명 정책, 저장 용량 제한 같은 보호 기능을 추가하는 것이 좋습니다.
