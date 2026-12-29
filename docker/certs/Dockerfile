FROM alpine:3.21
RUN apk add --no-cache openssl
COPY generate.sh /generate.sh
CMD ["/bin/sh", "/generate.sh"]
